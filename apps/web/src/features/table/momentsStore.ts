/**
 * What the top of the stage shows as it happens: the levels gained, the changes in who is in the party that nobody
 * chose or that everyone will remember, and the journal entries added, all after the page loaded. A result that comes out of a fight waits for the fight to end: the fight's summary shows it when the fight
 * has one, and the stage shows it when the fight closes with no summary. Everything waits while a round plays back,
 * so nothing shows before the round that caused it.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import {
  describeEvents,
  extendContextWithEntryNames,
  memberName,
  type TextContext,
} from '@bxvtt/shared/text';
import { create } from 'zustand';
import type { CompanyEntry } from '@/app';
import { fightHasSummary, isFightEntry } from '@/features/combat';
import { isOwnJournalEntry } from '@/features/journal';
import { levelGains, type LevelGain } from '@/features/sheet';

/** One journal entry for the journal note. */
export interface JournalMoment {
  key: string;
  text: string;
  speaker: string | null;
}

/** One change in who is in the party, for the party card. */
export interface PersonMoment {
  key: string;
  memberId: string;
  name: string;
  /** The feed's sentence for the event. */
  text: string;
  /** The feed's detail for the event, or `null` when it has none. */
  detail: string | null;
}

/** Levels gained, changes in the party, and journal entries, oldest first. */
export interface Moments {
  levels: LevelGain[];
  people: PersonMoment[];
  journals: JournalMoment[];
}

const NONE: Moments = { levels: [], people: [], journals: [] };

function join(a: Moments, b: Moments): Moments {
  if (isEmpty(b)) return a;
  return {
    levels: [...a.levels, ...b.levels],
    people: [...a.people, ...b.people],
    journals: [...a.journals, ...b.journals],
  };
}

function isEmpty(moments: Moments): boolean {
  return moments.levels.length === 0 && moments.people.length === 0 && moments.journals.length === 0;
}

/** Where the tracker stands in the feed. */
export interface Tracker {
  /** The newest feed `seq` read. */
  processed: number;
  /** What the open fight's entries brought, until the fight ends. */
  held: Moments;
  /** What waits to show until no round plays back. */
  queue: Moments;
}

/** Commands whose own dialog or page tells the person who sent them who left or changed. */
const SAID_BY_SCREEN: ReadonlySet<string> = new Set([
  'settle_retainers',
  'promote_retainer',
  'dismiss_retainer',
]);

type GameEvents = Extract<FeedEntry, { kind: 'game' }>['events'];

/** The person an event moved into or out of the party, when the party card shows it, or `null`. */
function changedPerson(event: GameEvents[number]): string | null {
  switch (event.event_type) {
    case 'member_added':
      return event.kind === 'companion' ? event.character_id : null;
    case 'member_removed':
      return event.reason === 'deserted' || event.reason === 'quit' ? event.character_id : null;
    case 'member_kind_changed':
      return event.kind === 'player_character' ? event.character_id : null;
    default:
      return null;
  }
}

/** The changes in the party that an entry brought, in the feed's words for a player. */
function personMoments(
  entry: Extract<FeedEntry, { kind: 'game' }>,
  ctx: TextContext,
  selfId: string | null,
): PersonMoment[] {
  if (entry.user_id === selfId && SAID_BY_SCREEN.has(entry.command_type ?? '')) return [];
  const changes = entry.events.flatMap((event, index) => {
    const memberId = event.visibility === 'referee' ? null : changedPerson(event);
    return memberId === null ? [] : [{ memberId, type: event.event_type, key: `${entry.seq}-${index}` }];
  });
  if (changes.length === 0) return [];
  // The whole entry is described, because the reason someone deserts is in the events beside the one that says it.
  const lines = describeEvents(entry.events, ctx, { only: 'player' });
  return changes.flatMap(({ memberId, type, key }) => {
    const line = lines.find((other) => other.eventType === type && other.actorIds[0] === memberId);
    if (line === undefined) return [];
    const name = memberName(memberId, ctx);
    return [{ key, memberId, name, text: line.text, detail: line.detail ?? null }];
  });
}

/**
 * The moments of one game entry: its levels gained, its changes in the party, and its journal entries, but not the
 * reader's own entries.
 */
export function entryMoments(
  entry: Extract<FeedEntry, { kind: 'game' }>,
  ctx: TextContext,
  selfId: string | null,
): Moments {
  const named = extendContextWithEntryNames(ctx, entry.names);
  const journals: JournalMoment[] = [];
  if (!isOwnJournalEntry(entry, selfId)) {
    entry.events.forEach((event, index) => {
      if (event.event_type !== 'journal_entry_added' || event.visibility === 'referee') return;
      const speaker = event.speaker?.trim() ?? '';
      journals.push({
        key: `${entry.seq}-${index}`,
        text: event.text,
        speaker: speaker === '' ? null : speaker,
      });
    });
  }
  return {
    levels: levelGains(entry.events, named, String(entry.seq)),
    people: personMoments(entry, named, selfId),
    journals,
  };
}

/**
 * Reads the game entries after `tracker.processed`. An entry outside a fight queues its moments. A fight's entries
 * hold theirs until the entry that ends the encounter: a fight with a summary drops them, because the summary shows
 * them, and a fight that closes with no summary queues them. A fight that a restored save undid drops them.
 *
 * @param tracker - Where the tracker stands.
 * @param feed - The feed, oldest first.
 * @param ctx - The text context.
 * @param selfId - The reader's user ID.
 */
export function trackEntries(
  tracker: Tracker,
  feed: readonly FeedEntry[],
  ctx: TextContext,
  selfId: string | null,
): Tracker {
  if ((feed.at(-1)?.seq ?? 0) <= tracker.processed) return tracker;
  let { held, queue } = tracker;
  let processed = tracker.processed;
  for (const entry of feed) {
    if (entry.seq <= tracker.processed) continue;
    processed = Math.max(processed, entry.seq);
    if (entry.kind !== 'game') continue;
    const moments = entryMoments(entry, ctx, selfId);
    if (isFightEntry(feed, entry.seq)) held = join(held, moments);
    else {
      // A fight that never ended left the game with its session, as when the referee restored a save during it. The
      // restored game never had what the fight brought, so nothing shows it.
      held = NONE;
      queue = join(queue, moments);
    }
    if (entry.events.some((event) => event.event_type === 'encounter_ended')) {
      if (!fightHasSummary(feed, entry.seq)) queue = join(queue, held);
      held = NONE;
    }
  }
  return { processed, held, queue };
}

interface MomentsState extends Moments {
  /** The table the moments belong to. */
  tableId: string | null;
  /** Where the tracker stands, or `null` until the table's feed first loads. */
  tracker: Tracker | null;
  /** Everyone the party has had since the stage mounted, by ID, as last seen. Someone who leaves keeps their token. */
  known: ReadonlyMap<string, CompanyEntry>;
  /** Records the party as it stands. */
  remember: (company: readonly CompanyEntry[]) => void;
  /**
   * Reads new feed entries, and shows what waits once no round plays back. The first call for a table starts after
   * the newest entry, so a reload never brings a moment back.
   */
  update: (input: {
    tableId: string;
    feed: readonly FeedEntry[];
    ctx: TextContext;
    selfId: string | null;
    playing: boolean;
  }) => void;
  closeLevels: () => void;
  closePeople: () => void;
  closeJournals: () => void;
  /** Forgets everything, when the stage mounts, so the next update starts after the newest entry. */
  reset: () => void;
}

export const useMoments = create<MomentsState>()((set, get) => ({
  ...NONE,
  tableId: null,
  tracker: null,
  known: new Map(),
  remember: (company) =>
    set((state) => ({
      known: new Map([...state.known, ...company.map((person) => [person.id, person] as const)]),
    })),
  update: ({ tableId, feed, ctx, selfId, playing }) => {
    const state = get();
    if (state.tableId !== tableId || state.tracker === null) {
      if (feed.length === 0) {
        if (state.tableId !== tableId) set({ ...NONE, tableId, tracker: null });
        return;
      }
      const newest = feed.at(-1)?.seq ?? 0;
      set({ ...NONE, tableId, tracker: { processed: newest, held: NONE, queue: NONE } });
      return;
    }
    let tracker = trackEntries(state.tracker, feed, ctx, selfId);
    let shown: Moments = { levels: state.levels, people: state.people, journals: state.journals };
    if (!playing && !isEmpty(tracker.queue)) {
      shown = join(shown, tracker.queue);
      tracker = { ...tracker, queue: NONE };
    }
    if (tracker === state.tracker) return;
    set({ tracker, ...shown });
  },
  reset: () => set({ ...NONE, tableId: null, tracker: null, known: new Map() }),
  closeLevels: () => set({ levels: [] }),
  closePeople: () => set({ people: [] }),
  closeJournals: () => set({ journals: [] }),
}));
