/**
 * Sums up a whole fight from the feed: how it ended, what the party defeated and what that's worth, what the
 * slain left behind, and who fell. Every number comes from the events bxapi reported.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import {
  creatureByLabel,
  encounterAudience,
  encounterOutcomeLabel,
  encounterOutcomeSentence,
  extendContextWithEntryNames,
  extendContextWithEvents,
  idKind,
  itemList,
  joinList,
  memberName,
  pluralize,
  countedLabel,
  isDefiniteLabel,
  isProperLabel,
  pluralNoun,
  capitalizeFirst,
  coinParts,
  prettifyId,
  type Coins,
  type TextContext,
} from '@bxvtt/shared/text';
import { playedFeed } from '@/app';
import type { AnyEvent } from './playback';

export interface FightSummary {
  /** `victory`, `fled`, `defeat`, or an encounter outcome such as `parley` or `evaded`. */
  outcome: string | null;
  title: string;
  /** One sentence about how it ended, or an empty string when the title says it all. */
  sentence: string;
  rounds: number;
  /** Whether the fight was on the battle grid, which the range track and the round replay can't draw. */
  tactical: boolean;
  /** "3 goblins slain", "2 skeletons escaped", by kind and how each was defeated. */
  defeated: Array<{ text: string; xp: number }>;
  xpTotal: number;
  /** Experience bxapi awarded each member now, when the ruleset awards it at once. */
  awards: Array<{ memberId: string; name: string; xp: number; levelAfter: number | null }>;
  /** What the slain left on the floor, as phrases. */
  loot: string[];
  fallen: string[];
  /** The names of the retainers who deserted as the fight ended. */
  deserted: string[];
  /** The names of the people who joined the party in the fight. */
  joined: string[];
  /** The names of the people who left the party in the fight, without those who deserted. */
  left: string[];
}

function str(event: AnyEvent, key: string): string | null {
  const value = event[key];
  return typeof value === 'string' ? value : null;
}

function num(event: AnyEvent, key: string): number | null {
  const value = event[key];
  return typeof value === 'number' ? value : null;
}

const DEFEAT_VERB: Record<string, string> = {
  slain: 'slain',
  fled: 'escaped',
  turned: 'turned',
  destroyed: 'destroyed',
  routed: 'driven off',
};

/**
 * The events of the fight that ends with the newest game entry: everything since the encounter opened, without what a
 * restored save undid.
 *
 * @param feed - The feed, oldest first.
 * @param endSeq - The `seq` of the entry that ended the fight.
 */
export function fightEntries(
  feed: readonly FeedEntry[],
  endSeq: number,
): Array<Extract<FeedEntry, { kind: 'game' }>> {
  const games = playedFeed(feed.filter((entry) => entry.seq <= endSeq)).filter(
    (e): e is Extract<FeedEntry, { kind: 'game' }> => e.kind === 'game',
  );
  let start = 0;
  for (let i = games.length - 1; i >= 0; i -= 1) {
    const events = games[i]?.events ?? [];
    if (events.some((e) => e.event_type === 'encounter_started')) {
      start = i;
      break;
    }
  }
  return games.slice(start);
}

/**
 * The outcomes of an encounter that, with no battle fought, close with no summary: a parley, an evasion, the
 * monsters leaving, a turning, or an escape from a chase.
 */
export const CLOSED_QUIETLY: ReadonlySet<string> = new Set([
  'parley',
  'evaded',
  'departed',
  'turned',
  'escaped',
]);

/** The events of a resolved battle round, on the range track or on the grid. */
const ROUND_EVENTS: ReadonlySet<string> = new Set(['battle_round', 'tactical_round']);

/**
 * The events by which the monsters act in their free round on the range track, which runs in the command that starts
 * the battle with no `battle_round` event. On the grid, the free round has its own `tactical_round`.
 */
const FREE_ROUND_EVENTS: ReadonlySet<string> = new Set(['attack_rolled', 'damage_dealt', 'spell_cast']);

/**
 * Whether the party fought a battle in the newest encounter in the feed: whether a battle round resolved in it, on
 * the range track or on the grid, as before a retreat that led to a chase. A battle that began but ended before a
 * round resolved, as when the referee breaks it off, counts as no battle. An encounter that ends with no battle, such
 * as after a parley, an evasion, or the monsters leaving, has no summary. When the feed doesn't reach back to the
 * encounter's start, the answer is `false`, so an earlier fight never counts.
 *
 * @param feed - The feed, oldest first.
 */
export function encounterHadBattle(feed: readonly FeedEntry[]): boolean {
  const played = playedFeed(feed);
  for (let i = played.length - 1; i >= 0; i -= 1) {
    const entry = played[i];
    if (entry?.kind !== 'game') continue;
    if (entryHasBattle(entry)) return true;
    if (entry.events.some((event) => event.event_type === 'encounter_started')) return false;
  }
  return false;
}

/**
 * Whether the newest encounter in the feed is known to have had no resolved battle round: the feed reaches back to
 * the encounter's start and holds no round since. `false` when the feed doesn't reach back that far.
 *
 * @param feed - The feed, oldest first.
 */
export function encounterHadNoRound(feed: readonly FeedEntry[]): boolean {
  const played = playedFeed(feed);
  for (let i = played.length - 1; i >= 0; i -= 1) {
    const entry = played[i];
    if (entry?.kind !== 'game') continue;
    if (entryHasBattle(entry)) return false;
    if (entry.events.some((event) => event.event_type === 'encounter_started')) return true;
  }
  return false;
}

/**
 * Whether a game entry holds a resolved battle round, on the range track or on the grid, or the monsters' free round
 * after they surprised the party.
 */
export function entryHasBattle(entry: Extract<FeedEntry, { kind: 'game' }>): boolean {
  if (entry.events.some((event) => ROUND_EVENTS.has(event.event_type))) return true;
  const start = entry.events.findIndex((event) => event.event_type === 'battle_started');
  return start >= 0 && entry.events.slice(start + 1).some((event) => FREE_ROUND_EVENTS.has(event.event_type));
}

/**
 * Whether a game entry belongs to a fight: it opens or closes an encounter, or it follows an opening with no close
 * between. These are the entries a fight's summary reads. When the feed doesn't reach back to an opening, the entry
 * belongs to none. A fight never reaches across sessions: a save restored during a fight, or a new game, leaves its
 * opening behind.
 *
 * @param feed - The feed, oldest first.
 * @param seq - The entry's `seq`.
 */
export function isFightEntry(feed: readonly FeedEntry[], seq: number): boolean {
  let session: string | null = null;
  for (let i = feed.length - 1; i >= 0; i -= 1) {
    const entry = feed[i];
    if (entry?.kind !== 'game' || entry.seq > seq) continue;
    session ??= entry.session_id;
    if (entry.session_id !== session) return false;
    for (let j = entry.events.length - 1; j >= 0; j -= 1) {
      const type = entry.events[j]?.event_type;
      if (type === 'encounter_started') return true;
      if (type === 'encounter_ended') return entry.seq === seq;
    }
  }
  return false;
}

/**
 * Whether a game entry is the party's first meeting with the creatures of an encounter: it opens the encounter and
 * doesn't end it. The text that the adventure adds there describes the creatures as the party finds them.
 */
export function isMeetingEntry(entry: Extract<FeedEntry, { kind: 'game' }>): boolean {
  const has = (type: string) => entry.events.some((event) => event.event_type === type);
  return has('encounter_started') && !has('encounter_ended');
}

/**
 * Whether the fight that the entry at `endSeq` ended gets a summary, as `closeEncounter` decides: a battle round
 * resolved in it, or it ended in a way that can't close quietly, such as a victory.
 *
 * @param feed - The feed, oldest first.
 * @param endSeq - The `seq` of the entry that ended the encounter.
 */
export function fightHasSummary(feed: readonly FeedEntry[], endSeq: number): boolean {
  const entries = fightEntries(feed, endSeq);
  if (entries.some(entryHasBattle)) return true;
  const end = entries.at(-1);
  const ended = end?.seq === endSeq ? end.events.find((e) => e.event_type === 'encounter_ended') : undefined;
  return ended?.event_type !== 'encounter_ended' || !CLOSED_QUIETLY.has(ended.outcome);
}

/**
 * The events of the fight and a text context that knows every name its entries recorded, so a summary names
 * monsters by their group after the encounter has closed or the page has reloaded.
 */
export function fightEvents(
  feed: readonly FeedEntry[],
  endSeq: number,
  ctx: TextContext,
): { events: AnyEvent[]; ctx: TextContext } {
  const entries = fightEntries(feed, endSeq);
  let named = ctx;
  for (const entry of entries) named = extendContextWithEntryNames(named, entry.names);
  // The summary names the groups the fight's entries recorded, and never those of a later encounter.
  const recorded = entries.filter((entry) => entry.names !== undefined);
  if (recorded.length > 0) {
    const groups = new Set(recorded.flatMap((entry) => Object.keys(entry.names?.groups ?? {})));
    named = { ...named, audienceGroups: [...groups] };
  }
  return { events: entries.flatMap((entry) => entry.events as AnyEvent[]), ctx: named };
}

/** Sums up a fight from its events. */
export function summarizeFight(events: readonly AnyEvent[], ctx: TextContext): FightSummary {
  const learned = extendContextWithEvents(ctx, events as never);
  let outcome: string | null = null;
  let rounds = 0;
  let tactical = false;
  const defeated = new Map<
    string,
    { label: string; plural: string | undefined; verb: string; routed: boolean; count: number; xp: number }
  >();
  const awards: FightSummary['awards'] = [];
  const loot: string[] = [];
  const fallen: string[] = [];
  const deserted: string[] = [];
  const joined: string[] = [];
  const left: string[] = [];
  let lootGp = 0;
  const lootCoins: Required<Coins> = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };

  const lootItems: string[] = [];
  for (const event of events) {
    switch (event.event_type) {
      case 'battle_round':
        rounds = Math.max(rounds, num(event, 'round') ?? 0);
        break;
      case 'tactical_round':
        tactical = true;
        rounds = Math.max(rounds, num(event, 'round') ?? 0);
        break;
      case 'battle_ended':
        outcome =
          event.code === 'battle.ended.victory'
            ? 'victory'
            : event.code === 'battle.ended.defeat'
              ? 'defeat'
              : 'fled';
        break;
      case 'encounter_ended': {
        // A retreat from monsters too slow to give chase ends the battle and the encounter at once (osrlib 2.18.0),
        // with the encounter's outcome `evaded`. The party escaped, as after a retreat that leads to a chase.
        const ended = str(event, 'outcome');
        if (outcome === 'fled' && ended === 'evaded') break;
        if (outcome === null || outcome === 'fled') outcome = ended ?? outcome;
        break;
      }
      case 'game_over':
        outcome = 'defeat';
        break;
      case 'monster_defeated': {
        const monsterId = str(event, 'monster_id') ?? '';
        const how = str(event, 'outcome') ?? 'slain';
        const template = str(event, 'template_id') ?? undefined;
        const known = learned.monsters[monsterId];
        // A player's copy has no template, so a monster the player's names don't cover reads as "monster".
        const label =
          known?.label ?? (template === undefined ? 'monster' : prettifyId(template).toLowerCase());
        // By label, so a named individual such as Gashnak One-Ear stays apart from the goblins he leads.
        const key = `${label}:${how}`;
        const entry = defeated.get(key) ?? {
          label,
          plural: known?.labelPlural,
          verb: DEFEAT_VERB[how] ?? how,
          routed: how === 'routed',
          count: 0,
          xp: 0,
        };
        entry.count += 1;
        entry.xp += num(event, 'xp') ?? 0;
        defeated.set(key, entry);
        break;
      }
      case 'xp_awarded': {
        const memberId = str(event, 'character_id') ?? '';
        awards.push({
          memberId,
          name: memberName(memberId, learned),
          // `gained` is what the character gained after the one-level limit. An event from before osrlib 2.7
          // has none, and its award is what the character gained.
          xp: num(event, 'gained') ?? num(event, 'modified_award') ?? num(event, 'award') ?? 0,
          levelAfter: num(event, 'level_after'),
        });
        break;
      }
      case 'loot_dropped': {
        lootGp += num(event, 'coins_gp_value') ?? 0;
        const coins = event.coins;
        if (typeof coins === 'object' && coins !== null) {
          for (const denomination of Object.keys(lootCoins) as (keyof Coins)[]) {
            const amount = (coins as Record<string, unknown>)[denomination];
            if (typeof amount === 'number') lootCoins[denomination] += amount;
          }
        }
        const ids = Array.isArray(event.item_ids)
          ? event.item_ids.filter((i): i is string => typeof i === 'string')
          : [];
        lootItems.push(...ids);
        break;
      }
      case 'death': {
        const target = str(event, 'target_id') ?? '';
        if (idKind(target) === 'character' && !fallen.includes(target)) fallen.push(target);
        break;
      }
      case 'member_added':
      case 'member_removed': {
        const name = str(event, 'name') ?? memberName(str(event, 'character_id') ?? '', learned);
        if (event.event_type === 'member_added') joined.push(name);
        else if (event.reason === 'deserted') deserted.push(name);
        else left.push(name);
        break;
      }
      case 'condition_gained': {
        const target = str(event, 'target_id') ?? '';
        if (
          str(event, 'condition') === 'petrified' &&
          idKind(target) === 'character' &&
          !fallen.includes(target)
        )
          fallen.push(target);
        break;
      }
      default:
        break;
    }
  }
  // The exact coins, such as 39 copper pieces. An event from before osrlib 2.7 has only their value in gold.
  const coinItems = coinParts(lootCoins);
  if (coinItems.length > 0) loot.push(...coinItems);
  else if (lootGp > 0) loot.push(`coins worth ${lootGp} gp`);
  loot.push(...itemList(lootItems, learned));

  const list = [...defeated.values()].map((d) => ({
    text: `${countedLabel(d.label, d.plural, d.count)} ${d.verb}`,
    xp: d.xp,
  }));
  const xpTotal = list.reduce((sum, d) => sum + d.xp, 0);
  let title: string;
  let sentence: string;
  switch (outcome) {
    case 'victory': {
      // Titled for this fight, so it never reads like winning the adventure.
      const kinds = new Map<string, { plural: string | undefined; count: number }>();
      for (const d of defeated.values()) {
        const kind = kinds.get(d.label) ?? { plural: d.plural, count: 0 };
        kind.count += d.count;
        kinds.set(d.label, kind);
      }
      const names = [...kinds.entries()].map(([label, k]) => {
        if ((isProperLabel(label) || isDefiniteLabel(label)) && k.count <= 1) return creatureByLabel(label);
        if (isDefiniteLabel(label)) return `the ${pluralNoun(label, k.plural)}`;
        return `the ${k.count === 1 ? label : (k.plural ?? pluralize(label))}`;
      });
      const one = kinds.size === 1 && [...kinds.values()][0]?.count === 1;
      // Every monster ran away or was turned, so none was beaten in the fight.
      const drivenOff = defeated.size > 0 && [...defeated.values()].every((d) => d.routed);
      const result = drivenOff ? 'driven off' : 'beaten';
      title =
        names.length > 0
          ? `${capitalizeFirst(joinList(names))} ${one ? 'is' : 'are'} ${result}`
          : 'The party wins the fight';
      // The title already says who won.
      sentence = '';
      break;
    }
    case 'defeat':
      title = 'Defeat';
      sentence = '';
      break;
    // A chase that a battle led to ends as `escaped`.
    case 'escaped':
    case 'fled':
      title = 'The party escapes';
      sentence = '';
      break;
    case 'departed':
      // The sentence is the title, without its period, so nothing repeats it.
      title = encounterOutcomeSentence(outcome, encounterAudience(learned)).replace(/\.$/, '');
      sentence = '';
      break;
    case null:
      title = 'The encounter ends';
      sentence = '';
      break;
    default:
      title = encounterOutcomeLabel(outcome);
      sentence = encounterOutcomeSentence(outcome, encounterAudience(learned));
  }
  return {
    outcome,
    title,
    sentence,
    rounds,
    tactical,
    defeated: list,
    xpTotal,
    awards,
    loot,
    fallen: fallen.map((id) => memberName(id, learned)),
    deserted,
    joined,
    left,
  };
}

/**
 * One sentence about experience: what bxapi awarded each member, when the entries carry the award, and otherwise,
 * for a referee only, what the defeated monsters are worth. A monster's experience value gives away its Hit Dice,
 * so a player's copy of the events leaves it out, and a player sees the sentence only once the party is awarded.
 *
 * @param summary - The fight's summary.
 * @param options.referee - Whether the viewer is a referee with the lens on.
 */
export function xpSentence(summary: FightSummary, options: { referee?: boolean } = {}): string | null {
  // A member who gained nothing, such as one held back by the one-level limit, isn't listed with 0 XP.
  const gained = summary.awards.filter((a) => a.xp > 0);
  if (gained.length > 0) {
    const parts = gained.map((a) => `${a.name} ${a.xp} XP`);
    return `Experience awarded: ${joinList(parts)}.`;
  }
  if (options.referee && summary.xpTotal > 0)
    return `The defeated monsters are worth ${summary.xpTotal} experience points to the party.`;
  return null;
}
