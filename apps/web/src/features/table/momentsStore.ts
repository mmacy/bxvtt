/**
 * What the top of the stage shows as it happens: the levels gained, the changes in who is in the party that nobody
 * chose or that everyone will remember, and the journal entries added, all after the page loaded. A result that comes
 * out of a fight waits for the fight to end: the fight's summary shows it when the fight has one, and the stage shows it
 * when the fight closes with no summary. Everything waits while a round plays back, so nothing shows before the round
 * that caused it. A card that is open drops what later events make false, such as who controls a companion.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import {
  commandInfo,
  describeEvents,
  extendContextWithEntryNames,
  memberName,
  type TextContext,
} from '@bxvtt/shared/text';
import { create } from 'zustand';
import type { CompanyEntry } from '@/app';
import { fightHasSummary, isFightEntry } from '@/features/combat';
import { changedPerson } from '@/features/feed';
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
  /** Whether the reader sent the referee command behind the event, whose own result a screen reader already heard. */
  heard: boolean;
}

/** Levels gained, changes in the party, and journal entries, oldest first. */
export interface Moments {
  levels: LevelGain[];
  people: PersonMoment[];
  journals: JournalMoment[];
}

const NONE: Moments = { levels: [], people: [], journals: [] };

/** What a run of entries brought, with what it makes false on the cards that are already open. */
export interface News extends Moments {
  /** The IDs of the people who left the party. */
  gone: string[];
  /** The IDs of the people whose orders went to someone else, or who are no longer what they joined as. */
  handedOver: string[];
}

const NO_NEWS: News = { ...NONE, gone: [], handedOver: [] };

/**
 * The cards after some news. Someone who left has no level row, and the party card has one line for each person, the
 * latest. The line of someone who changed hands keeps its sentence and drops its detail, which said who controls them.
 */
function withNews(cards: Moments, news: News): Moments {
  const replaced = new Set([...news.gone, ...news.people.map((change) => change.memberId)]);
  return {
    levels: [...cards.levels.filter((gain) => !news.gone.includes(gain.memberId)), ...news.levels],
    people: [
      ...cards.people
        .filter((change) => !replaced.has(change.memberId))
        .map((change) =>
          change.detail !== null && news.handedOver.includes(change.memberId)
            ? { ...change, detail: null }
            : change,
        ),
      ...news.people,
    ],
    journals: [...cards.journals, ...news.journals],
  };
}

function join(a: News, b: News): News {
  if (isEmpty(b)) return a;
  return {
    ...withNews(a, b),
    gone: [...a.gone, ...b.gone],
    handedOver: [...a.handedOver, ...b.handedOver],
  };
}

function isEmpty(news: News): boolean {
  return Object.values(news).every((list: readonly unknown[]) => list.length === 0);
}

/** Where the tracker stands in the feed. */
export interface Tracker {
  /** The newest feed `seq` read. */
  processed: number;
  /** What the open fight's entries brought, until the fight ends. */
  held: News;
  /** What waits to show until no round plays back. */
  queue: News;
}

/** Commands whose own dialog or page tells the person who sent them who left or changed. */
const SAID_BY_SCREEN: ReadonlySet<string> = new Set([
  'settle_retainers',
  'promote_retainer',
  'dismiss_retainer',
]);

/** Whether a feed entry brought a level. */
export function isFromEntry(gain: LevelGain, seq: number): boolean {
  return gain.key.startsWith(`${seq}-`);
}

/** The latest change of each person, in order. */
function latest(changes: readonly PersonMoment[]): PersonMoment[] {
  return changes.filter(
    (change, index) => !changes.slice(index + 1).some((later) => later.memberId === change.memberId),
  );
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
  const heard = entry.user_id === selfId && commandInfo(entry.command_type ?? '').kind === 'referee';
  // The whole entry is described, because the reason someone deserts is in the events beside the one that says it.
  const lines = describeEvents(entry.events, ctx, { only: 'player' });
  return changes.flatMap(({ memberId, type, key }) => {
    const line = lines.find((other) => other.eventType === type && other.actorIds[0] === memberId);
    if (line === undefined) return [];
    const name = memberName(memberId, ctx);
    return [{ key, memberId, name, text: line.text, detail: line.detail ?? null, heard }];
  });
}

/**
 * The moments of one game entry: its levels gained, its changes in the party, and its journal entries, but not the
 * reader's own entries. It also names the people whose earlier moments the entry makes false.
 */
export function entryMoments(
  entry: Extract<FeedEntry, { kind: 'game' }>,
  ctx: TextContext,
  selfId: string | null,
): News {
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
  const seen = entry.events.filter((event) => event.visibility !== 'referee');
  const gone = seen.flatMap((event) => (event.event_type === 'member_removed' ? [event.character_id] : []));
  return {
    levels: levelGains(entry.events, named, String(entry.seq)).filter(
      (gain) => !gone.includes(gain.memberId),
    ),
    people: latest(personMoments(entry, named, selfId)),
    journals,
    gone,
    handedOver: seen.flatMap((event) =>
      event.event_type === 'control_changed' || event.event_type === 'member_kind_changed'
        ? [event.character_id]
        : [],
    ),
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
      held = NO_NEWS;
      queue = join(queue, moments);
    }
    if (entry.events.some((event) => event.event_type === 'encounter_ended')) {
      // A summary shows what the fight brought, and the open cards still drop what it made false.
      const { gone, handedOver } = held;
      queue = join(queue, fightHasSummary(feed, entry.seq) ? { ...NO_NEWS, gone, handedOver } : held);
      held = NO_NEWS;
    }
  }
  return { processed, held, queue };
}

interface MomentsState extends Moments {
  /** Journal entries that arrived while the story was in view. No card shows them, and they are read out once. */
  told: JournalMoment[];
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
    /** Whether the reader has the story in view, which shows a journal entry on its own. */
    storyShown: boolean;
  }) => void;
  /** Closes the level card, or drops the levels of one feed entry, by its `seq`, that another card shows. */
  closeLevels: (seq?: number) => void;
  closePeople: () => void;
  closeJournals: () => void;
  /** Forgets everything, when the stage mounts, so the next update starts after the newest entry. */
  reset: () => void;
}

export const useMoments = create<MomentsState>()((set, get) => ({
  ...NONE,
  told: [],
  tableId: null,
  tracker: null,
  known: new Map(),
  remember: (company) =>
    set((state) => ({
      known: new Map([...state.known, ...company.map((person) => [person.id, person] as const)]),
    })),
  update: ({ tableId, feed, ctx, selfId, playing, storyShown }) => {
    const state = get();
    if (state.tableId !== tableId || state.tracker === null) {
      if (feed.length === 0) {
        if (state.tableId !== tableId) set({ ...NONE, told: [], tableId, tracker: null });
        return;
      }
      const newest = feed.at(-1)?.seq ?? 0;
      set({ ...NONE, told: [], tableId, tracker: { processed: newest, held: NO_NEWS, queue: NO_NEWS } });
      return;
    }
    let tracker = trackEntries(state.tracker, feed, ctx, selfId);
    let shown: Moments = { levels: state.levels, people: state.people, journals: state.journals };
    let { told } = state;
    // The journal keeps the entry, so a note leaves as its reader walks the party on. A walk by someone else leaves it to
    // whoever is still reading.
    const { processed } = state.tracker;
    const walkedOn = feed.some(
      (entry) =>
        entry.seq > processed &&
        entry.kind === 'game' &&
        entry.user_id === selfId &&
        entry.events.some((event) => event.event_type === 'party_moved'),
    );
    if (walkedOn && shown.journals.length > 0) shown = { ...shown, journals: [] };
    if (!playing && !isEmpty(tracker.queue)) {
      const { queue } = tracker;
      if (storyShown && queue.journals.length > 0) told = [...told, ...queue.journals];
      shown = withNews(shown, storyShown ? { ...queue, journals: [] } : queue);
      tracker = { ...tracker, queue: NO_NEWS };
    }
    if (tracker === state.tracker) return;
    set({ tracker, told, ...shown });
  },
  reset: () => set({ ...NONE, told: [], tableId: null, tracker: null, known: new Map() }),
  closeLevels: (seq) =>
    set((state) => ({
      levels: seq === undefined ? [] : state.levels.filter((gain) => !isFromEntry(gain, seq)),
    })),
  closePeople: () => set({ people: [] }),
  closeJournals: () => set({ journals: [] }),
}));
