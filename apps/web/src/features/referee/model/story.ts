/**
 * The Quests tab's index of the adventure: every flag with the values the adventure uses and what uses each one,
 * and the text each quest, flag, gate, and trigger is found by. Everything here reads the document. None of it
 * decides whether a condition holds or what firing a trigger does: the engine does.
 */
import { ROUNDS_PER_TURN, triggerTitles, type AdventureGate } from '@bxvtt/shared/text';
import type { Adventure, Condition, QuestSpec, TriggerClause } from './adventure';
import { isFlagValue, type FlagValue } from './describe';

/** A quest, flag, gate, or trigger in the Quests tab, which a link inside the tab can open. */
export interface StoryTarget {
  kind: 'quest' | 'flag' | 'gate' | 'trigger';
  id: string;
}

/**
 * One thing the adventure does with a flag, as a sentence with the name of the part that does it: `Set by the
 * trigger ` + `Sluice runs` + `.`. The name links to `target` in the Quests tab.
 */
export interface FlagUse {
  before: string;
  label: string;
  after: string;
  target: StoryTarget;
}

/** A use in plain text: `Set by the trigger Sluice runs.` */
export function flagUseText(use: FlagUse): string {
  return `${use.before}${use.label}${use.after}`;
}

/**
 * What tells one use from another: the part that does it and how it does it. Two parts can share a title, so the
 * text alone doesn't.
 */
export function flagUseKey(use: FlagUse): string {
  return `${use.target.kind}\u0000${use.target.id}\u0000${use.before}`;
}

/** A flag the Quests tab lists: the values the adventure uses with what uses each, and the uses of any value. */
export interface FlagEntry {
  key: string;
  /** Whether the adventure reads the flag as a count: a `flag_at_least` condition or an `increment_flag` names it. */
  counted: boolean;
  values: Array<{ value: FlagValue; uses: FlagUse[] }>;
  /** Uses that watch for any value: a `flag_set` pattern with `value: null`. */
  anyUses: FlagUse[];
}

function sameValue(a: FlagValue, b: FlagValue): boolean {
  return typeof a === typeof b && a === b;
}

const NATURAL = new Intl.Collator(undefined, { numeric: true });

/** Sorts strings as people do, so `item2` comes before `item10`. */
export function compareNatural(a: string, b: string): number {
  return NATURAL.compare(a, b);
}

const countedKeys = new WeakMap<Adventure, ReadonlySet<string>>();

/**
 * The flag keys that the adventure reads as counts: a `flag_at_least` condition tests the key, or an
 * `increment_flag` consequence adds to it, anywhere in the document. A document doesn't change, so each is read
 * once.
 */
export function countedFlagKeys(adventure: Adventure): ReadonlySet<string> {
  const cached = countedKeys.get(adventure);
  if (cached) return cached;
  const keys = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== 'object' || node === null) return;
    const record = node as Record<string, unknown>;
    if (
      (record.condition_type === 'flag_at_least' || record.command_type === 'increment_flag') &&
      typeof record.key === 'string'
    ) {
      keys.add(record.key);
    }
    Object.values(record).forEach(visit);
  };
  visit(adventure.triggers);
  visit(adventure.quests);
  visit(adventure.dungeons);
  countedKeys.set(adventure, keys);
  return keys;
}

/**
 * Every flag key the Quests tab lists, each with what the adventure does with it.
 *
 * @param adventure - The adventure document.
 * @param gates - The adventure's gates, from `adventureGates`.
 * @param keys - The keys to list: every key the adventure uses and every key play has set.
 */
export function flagCatalog(
  adventure: Adventure,
  gates: readonly AdventureGate[],
  keys: readonly string[],
): FlagEntry[] {
  const entries = new Map<string, FlagEntry>();
  const counted = countedFlagKeys(adventure);
  const entry = (key: string) => {
    let found = entries.get(key);
    if (!found) {
      found = { key, counted: counted.has(key), values: [], anyUses: [] };
      entries.set(key, found);
    }
    return found;
  };
  const addValue = (key: string, value: FlagValue, use: FlagUse) => {
    const e = entry(key);
    let slot = e.values.find((v) => sameValue(v.value, value));
    if (!slot) {
      slot = { value, uses: [] };
      e.values.push(slot);
    }
    if (!slot.uses.some((u) => flagUseKey(u) === flagUseKey(use))) slot.uses.push(use);
  };
  const addAny = (key: string, use: FlagUse) => {
    const e = entry(key);
    if (!e.anyUses.some((u) => flagUseKey(u) === flagUseKey(use))) e.anyUses.push(use);
  };
  const checks = (conditions: readonly Condition[] | null | undefined, use: Omit<FlagUse, 'after'>) => {
    for (const condition of conditions ?? []) {
      if (condition.condition_type === 'flag_equals')
        addValue(condition.key, condition.value, { ...use, after: '.' });
    }
  };
  const watches = (clause: TriggerClause | null | undefined, use: FlagUse) => {
    const pattern = clause?.pattern;
    if (pattern?.pattern_type !== 'flag_set') return;
    if (isFlagValue(pattern.value)) addValue(pattern.key, pattern.value, use);
    else addAny(pattern.key, use);
  };

  const titles = triggerTitles(adventure.triggers);
  for (const trigger of adventure.triggers) {
    const target: StoryTarget = { kind: 'trigger', id: trigger.id };
    const label = titles.get(trigger.id) ?? trigger.id;
    for (const consequence of trigger.consequences) {
      const c = consequence as unknown as Record<string, unknown>;
      if (c.command_type === 'set_flag' && typeof c.key === 'string' && isFlagValue(c.value)) {
        addValue(c.key, c.value, { before: 'Set by the trigger ', label, after: '.', target });
      }
    }
    checks(trigger.conditions, { before: 'Checked by the trigger ', label, target });
    const before = trigger.conditions.length > 0 ? 'Can fire the trigger ' : 'Fires the trigger ';
    watches({ pattern: trigger.when, conditions: trigger.conditions }, { before, label, after: '.', target });
  }
  for (const quest of adventure.quests) {
    questUses(quest, addValue, checks, watches);
  }
  for (const gate of gates) {
    const condition = gate.requires.condition;
    if (condition.condition_type === 'flag_equals') {
      addValue(condition.key, condition.value, {
        before: 'Checked by the gate ',
        label: gate.title,
        after: '.',
        target: { kind: 'gate', id: gate.id },
      });
    }
  }
  for (const key of keys) entry(key);
  for (const e of entries.values()) e.values.sort((a, b) => compareNatural(String(a.value), String(b.value)));
  return [...entries.values()].sort((a, b) => compareNatural(a.key, b.key));
}

function questUses(
  quest: QuestSpec,
  addValue: (key: string, value: FlagValue, use: FlagUse) => void,
  checks: (conditions: readonly Condition[] | null | undefined, use: Omit<FlagUse, 'after'>) => void,
  watches: (clause: TriggerClause | null | undefined, use: FlagUse) => void,
) {
  const target: StoryTarget = { kind: 'quest', id: quest.id };
  const name = quest.name;
  for (const reward of quest.rewards) {
    const c = reward as unknown as Record<string, unknown>;
    if (c.command_type === 'set_flag' && typeof c.key === 'string' && isFlagValue(c.value)) {
      addValue(c.key, c.value, { before: 'Set as a reward for ', label: name, after: '.', target });
    }
  }
  watches(quest.activation, { before: 'Starts ', label: name, after: '.', target });
  checks(quest.activation?.conditions, { before: 'Checked to start ', label: name, target });
  watches(quest.failure, { before: 'Fails ', label: name, after: '.', target });
  checks(quest.failure?.conditions, { before: 'Checked to fail ', label: name, target });
  for (const objective of quest.objectives) {
    const label = objective.name;
    const after = ` in ${name}.`;
    watches(objective.when, { before: 'Completes the objective ', label, after, target });
    for (const condition of objective.when.conditions ?? []) {
      if (condition.condition_type === 'flag_equals')
        addValue(condition.key, condition.value, {
          before: 'Checked by the objective ',
          label,
          after,
          target,
        });
    }
    watches(objective.reveal_when, { before: 'Reveals the objective ', label, after, target });
    for (const condition of objective.reveal_when?.conditions ?? []) {
      if (condition.condition_type === 'flag_equals')
        addValue(condition.key, condition.value, {
          before: 'Checked to reveal the objective ',
          label,
          after,
          target,
        });
    }
  }
}

/**
 * Whether a flag's current value matches none of the values the adventure uses for it, by type and text. A flag
 * that the adventure only watches for any value, or that it doesn't use, never mismatches. This compares strings
 * and numbers the document contains. It doesn't say whether any condition holds.
 */
export function matchesNoAuthoredValue(entry: FlagEntry, current: unknown): boolean {
  if (current === undefined || entry.values.length === 0) return false;
  return !entry.values.some((v) => isFlagValue(current) && sameValue(v.value, current));
}

/** Text for a search to compare: lower case, without the marks on accented letters, so `corvane` finds `Corvâne`. */
export function searchText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The words of a search query, in the form {@link searchText} gives. */
export function queryWords(query: string): string[] {
  return searchText(query).split(/\s+/).filter(Boolean);
}

/**
 * Whether every word of a query appears in a part's search text. Build the text with {@link searchText}, once for
 * a part, so a keystroke doesn't fold every part's text again.
 */
export function matchesQuery(haystack: string, words: readonly string[]): boolean {
  return words.every((word) => haystack.includes(word));
}

/** The author's text fields of a narrative block, for a search. */
export function narrativeText(narrative: Record<string, unknown> | null | undefined): string {
  if (!narrative) return '';
  return Object.values(narrative)
    .filter((value): value is string => typeof value === 'string')
    .join(' ');
}

/**
 * What a search reads of each part, built the first time a search asks and kept after. Building the text of every
 * part reads every sentence of the adventure, so a tab that nobody searches, and each game update, build none.
 */
export class SearchIndex {
  private readonly texts = new Map<string, string>();

  /** @param build - The text a part is found by, as plain text. */
  constructor(private readonly build: (target: StoryTarget) => string) {}

  /**
   * Whether every word of a query appears in a part's text. No words match every part.
   *
   * @param target - The part.
   * @param words - The query's words, from {@link queryWords}.
   */
  matches(target: StoryTarget, words: readonly string[]): boolean {
    if (words.length === 0) return true;
    const key = `${target.kind}\u0000${target.id}`;
    let text = this.texts.get(key);
    if (text === undefined) {
      text = searchText(this.build(target));
      this.texts.set(key, text);
    }
    return matchesQuery(text, words);
  }
}

/**
 * How long ago the adventure last wrote a flag, in whole turns, for the flag's header: `Set 3 turns ago`, or
 * `Set this turn` within the first turn. A trigger on `time_elapsed` counts turns from that write. A flag with no
 * recorded round, one written before osrlib 2.29.0, gets `null`.
 *
 * @param writtenAt - The round of the flag's latest write, from the referee view's `flag_rounds`.
 * @param now - The game clock in rounds, from the referee view's `clock_rounds`.
 */
export function flagAge(writtenAt: number | undefined, now: number): string | null {
  if (writtenAt === undefined) return null;
  const turns = Math.floor((now - writtenAt) / ROUNDS_PER_TURN);
  if (turns < 1) return 'Set this turn';
  return turns === 1 ? 'Set 1 turn ago' : `Set ${turns} turns ago`;
}
