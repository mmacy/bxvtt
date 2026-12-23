/**
 * The journal entries the reader hasn't read in the journal section: the `journal_entry_added` events in feed
 * entries newer than the last feed `seq` this browser marked read at the table. The mark is kept in browser storage
 * for each table, and a browser with no mark starts with everything read.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { scopedStorage, useStoryFeed, useGame, useTableId, useTableUser } from '@/app';

const store = scopedStorage('journal');

/** One journal entry the reader hasn't read, from its feed entry. */
export interface UnreadJournalEntry {
  /** The feed entry's `seq`. */
  seq: number;
  text: string;
  /** The game clock in rounds when the entry was added, as the journal states it. */
  rounds: number;
  speaker: string | null;
}

/** Whether a feed entry is the reader's own `add_journal_entry`, which the reader wrote and never needs to read. */
export function isOwnJournalEntry(entry: FeedEntry, selfId: string | null): boolean {
  return entry.kind === 'game' && entry.command_type === 'add_journal_entry' && entry.user_id === selfId;
}

/**
 * The journal entries in a feed after a `seq`, oldest first, leaving out the reader's own `add_journal_entry`.
 *
 * @param feed - The feed, oldest first.
 * @param afterSeq - The last `seq` read.
 * @param selfId - The reader's user ID.
 * @param sessionId - The current game's session. An entry from an earlier session, which a restored save or a new
 *   game left behind, isn't in the journal, so it never counts.
 */
export function journalEntriesAfter(
  feed: readonly FeedEntry[],
  afterSeq: number,
  selfId: string | null,
  sessionId: string | null = null,
): UnreadJournalEntry[] {
  const out: UnreadJournalEntry[] = [];
  for (const entry of feed) {
    if (entry.kind !== 'game' || entry.seq <= afterSeq || isOwnJournalEntry(entry, selfId)) continue;
    if (sessionId !== null && entry.session_id !== sessionId) continue;
    for (const event of entry.events) {
      if (event.event_type !== 'journal_entry_added' || event.visibility === 'referee') continue;
      const speaker = event.speaker?.trim() ?? '';
      out.push({
        seq: entry.seq,
        text: event.text,
        rounds: event.rounds,
        speaker: speaker === '' ? null : speaker,
      });
    }
  }
  return out;
}

/**
 * The indexes of the journal's entries that match unread entries: for each unread entry, the newest journal entry
 * with the same time, text, and speaker that no other unread entry has matched.
 *
 * @param journal - The journal from the player view, oldest first.
 * @param unread - The unread entries.
 */
export function unreadJournalIndexes(
  journal: ReadonlyArray<{ rounds: number; text: string; speaker?: string | null }>,
  unread: readonly UnreadJournalEntry[],
): Set<number> {
  const matched = new Set<number>();
  for (const entry of unread) {
    for (let index = journal.length - 1; index >= 0; index -= 1) {
      const candidate = journal[index];
      if (candidate === undefined || matched.has(index)) continue;
      const speaker = candidate.speaker?.trim() || null;
      if (candidate.rounds === entry.rounds && candidate.text === entry.text && speaker === entry.speaker) {
        matched.add(index);
        break;
      }
    }
  }
  return matched;
}

interface JournalReadState {
  /** The last feed `seq` read at each table, or nothing for a table this browser hasn't marked. */
  read: Record<string, number>;
  /** Whether the journal section is on screen, so its entries are being read. */
  viewing: boolean;
  markRead: (tableId: string, seq: number) => void;
  setViewing: (viewing: boolean) => void;
}

function storedSeq(tableId: string): number | null {
  const value = store.read(`read.${tableId}`);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const useJournalRead = create<JournalReadState>()((set, get) => ({
  read: {},
  viewing: false,
  markRead: (tableId, seq) => {
    if (get().read[tableId] === seq) return;
    store.write(`read.${tableId}`, seq);
    set((state) => ({ read: { ...state.read, [tableId]: seq } }));
  },
  setViewing: (viewing) => set({ viewing }),
}));

/** Marks every journal entry up to a feed `seq` read at a table. */
export function markJournalRead(tableId: string, seq: number): void {
  useJournalRead.getState().markRead(tableId, seq);
}

/** Says whether the journal section is on screen. */
export function setJournalViewing(viewing: boolean): void {
  useJournalRead.getState().setViewing(viewing);
}

/**
 * The reader's unread journal entries at this table, and whether the journal section is on screen. The first time
 * this browser opens the table, once the feed has loaded, everything in it counts as read.
 */
export function useUnreadJournal(): {
  unread: UnreadJournalEntry[];
  viewing: boolean;
  /** The last feed `seq` read, or `null` before this browser first marks the table. */
  lastRead: number | null;
} {
  const tableId = useTableId();
  // A journal entry that a round wrote waits for the board, as its line in the story does.
  const { entries: feed, settled } = useStoryFeed();
  const selfId = useTableUser()?.id ?? null;
  const sessionId = useGame()?.session_id ?? null;
  const kept = useJournalRead((s) => s.read[tableId]);
  const viewing = useJournalRead((s) => s.viewing);
  const lastRead = kept ?? storedSeq(tableId);
  const newest = feed.length === 0 ? null : settled;
  // The table has its first snapshot before the play screen mounts, so an empty feed here is an empty feed, and an
  // entry that arrives next is unread.
  useEffect(() => {
    if (lastRead === null) markJournalRead(tableId, newest ?? 0);
  }, [lastRead, newest, tableId]);
  const unread = useMemo(
    () => (lastRead === null ? [] : journalEntriesAfter(feed, lastRead, selfId, sessionId)),
    [feed, lastRead, selfId, sessionId],
  );
  return { unread, viewing, lastRead };
}
