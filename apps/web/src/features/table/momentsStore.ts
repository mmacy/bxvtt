/**
 * What the top of the stage shows as it happens: the levels gained and the journal entries added after the page
 * loaded. A result that comes out of a fight waits for the fight to end: the fight's summary shows it when the fight
 * has one, and the stage shows it when the fight closes with no summary. Everything waits while a round plays back,
 * so nothing shows before the round that caused it.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import { extendContextWithEntryNames, type TextContext } from '@bxvtt/shared/text';
import { create } from 'zustand';
import { fightHasSummary, isFightEntry } from '@/features/combat';
import { isOwnJournalEntry } from '@/features/journal';
import { levelGains, type LevelGain } from '@/features/sheet';

/** One journal entry for the journal note. */
export interface JournalMoment {
  key: string;
  text: string;
  speaker: string | null;
}

/** Levels gained and journal entries, oldest first. */
export interface Moments {
  levels: LevelGain[];
  journals: JournalMoment[];
}

const NONE: Moments = { levels: [], journals: [] };

function join(a: Moments, b: Moments): Moments {
  if (b.levels.length === 0 && b.journals.length === 0) return a;
  return { levels: [...a.levels, ...b.levels], journals: [...a.journals, ...b.journals] };
}

function isEmpty(moments: Moments): boolean {
  return moments.levels.length === 0 && moments.journals.length === 0;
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

/** The moments of one game entry: its levels gained and its journal entries, but not the reader's own entries. */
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
  return { levels: levelGains(entry.events, named, String(entry.seq)), journals };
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
  closeJournals: () => void;
  /** Forgets everything, when the stage mounts, so the next update starts after the newest entry. */
  reset: () => void;
}

export const useMoments = create<MomentsState>()((set, get) => ({
  ...NONE,
  tableId: null,
  tracker: null,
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
    let shown: Moments = { levels: state.levels, journals: state.journals };
    if (!playing && !isEmpty(tracker.queue)) {
      shown = join(shown, tracker.queue);
      tracker = { ...tracker, queue: NONE };
    }
    if (tracker === state.tracker) return;
    set({ tracker, ...shown });
  },
  reset: () => set({ ...NONE, tableId: null, tracker: null }),
  closeLevels: () => set({ levels: [] }),
  closeJournals: () => set({ journals: [] }),
}));
