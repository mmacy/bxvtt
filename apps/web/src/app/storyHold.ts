/**
 * What the story leaves out while the board plays a round, so the story never tells a result before the board shows it.
 *
 * The board that plays publishes a {@link StoryHold}, and every reader of the story takes its entries from
 * {@link useStoryFeed} instead of `useFeed`. A game entry that the board plays stays out of the story until its first
 * beat, then grows with each beat, and is whole once the board has played it or the viewer has skipped it. A game entry
 * after a held one waits with it, so the story keeps its order. What people write shows at once.
 *
 * The part of an entry that moves a fight to the grid ends where the battlefield opens. The rest is the grid's to show,
 * so the story has it once the grid's board takes over, even when the viewer skips the round.
 *
 * The hold names the entries by a test, not by a list, so an entry that arrives is held in the same render that brings
 * it.
 */
import type { FeedEntry, GameEntry, GameState } from '@bxvtt/shared/protocol';
import { useLayoutEffect, useMemo } from 'react';
import { create } from 'zustand';
import { playedOpening } from './battleOpening';
import { moveToGrid } from './fightMove';
import { useFeed, useGame } from './table/hooks';

export interface StoryHold {
  /** Whether the board plays an entry. Pass a stable function. */
  plays: (entry: GameEntry) => boolean;
  /** The newest entry the board has played or skipped. It and every entry before it show in full. */
  done: number;
  /** The grid can continue the entry past the cut where the range board stopped. */
  onGrid?: boolean;
  /** The entry that plays now, and how many of its events the story has, or `null` before a beat plays. */
  partial: { seq: number; events: number } | null;
}

interface StoryHoldState {
  hold: StoryHold | null;
  setHold: (hold: StoryHold | null) => void;
  /** The entries whose beats the board's strip has read out, so the story doesn't announce them again. */
  spoken: ReadonlySet<number>;
  markSpoken: (seq: number) => void;
}

export const useStoryHold = create<StoryHoldState>()((set) => ({
  hold: null,
  setHold: (hold) =>
    set((state) =>
      state.hold?.plays === hold?.plays &&
      state.hold?.done === hold?.done &&
      state.hold?.onGrid === hold?.onGrid &&
      state.hold?.partial?.seq === hold?.partial?.seq &&
      state.hold?.partial?.events === hold?.partial?.events
        ? state
        : { hold },
    ),
  spoken: new Set(),
  markSpoken: (seq) =>
    set((state) => (state.spoken.has(seq) ? state : { spoken: new Set([...state.spoken, seq]) })),
}));

/** The whole entry behind each entry that the story has only part of. */
const wholes = new WeakMap<GameEntry, GameEntry>();

/**
 * The whole entry behind one that the story has part of, or the entry itself. What a line says can depend on a later
 * event, so the narration reads the whole entry and tells only the part.
 */
export function wholeEntry(entry: GameEntry): GameEntry {
  return wholes.get(entry) ?? entry;
}

function firstEvents(entry: GameEntry, events: number): GameEntry {
  const part = {
    ...entry,
    events: entry.events.slice(0, events),
    messages: entry.messages.slice(0, events),
  };
  wholes.set(part, entry);
  return part;
}

export interface StoryFeed {
  /** The entries the story has, oldest first. */
  entries: readonly FeedEntry[];
  /** The newest `seq` with nothing held at or before it, so the reader can have read everything up to it. */
  settled: number;
  /** The `seq` of the entry the story has only part of, or `null`. */
  partial: number | null;
}

/** The feed as the story has it now. */
export function storyFeed(feed: readonly FeedEntry[], hold: StoryHold | null): StoryFeed {
  const last = feed.at(-1)?.seq ?? 0;
  if (hold === null || last <= hold.done) return { entries: feed, settled: last, partial: null };
  const entries: FeedEntry[] = [];
  let heldFrom: number | null = null;
  let partial: number | null = null;
  for (const entry of feed) {
    if (entry.kind !== 'game' || entry.seq <= hold.done) {
      entries.push(entry);
      continue;
    }
    if (heldFrom === null && !hold.plays(entry)) {
      entries.push(entry);
      continue;
    }
    if (heldFrom === null && hold.partial?.seq === entry.seq) {
      partial = entry.seq;
      const end = hold.onGrid ? null : moveToGrid(entry);
      entries.push(firstEvents(entry, Math.min(hold.partial.events, end ?? Infinity)));
    }
    heldFrom ??= entry.seq;
  }
  return heldFrom === null
    ? { entries: feed, settled: last, partial: null }
    : { entries, settled: Math.min(last, heldFrom - 1), partial };
}

const HOLD_ALL = (): boolean => true;

/**
 * The hold for the entry that starts a battle, until the battle's board takes over, or `null`. The board plays what the
 * entry says of the monsters' first turns, so the story waits for the board to say so. The entry can arrive before the
 * game state that opens the board or after it.
 */
function openingHold(feed: readonly FeedEntry[], game: GameState | null): StoryHold | null {
  const newest = feed.findLast((entry): entry is GameEntry => entry.kind === 'game');
  if (game === null || newest === undefined || newest.session_id !== game.session_id) return null;
  if (newest.revision < game.revision) return null;
  // A battle that is over before its board opens has nothing to play.
  const opened = newest.revision === game.revision;
  if (opened && ((game.mode !== 'battle' && game.mode !== 'tactical') || playedOpening(newest))) return null;
  if (!newest.events.some((event) => event.event_type === 'battle_started')) return null;
  return { plays: HOLD_ALL, done: newest.seq - 1, partial: null };
}

/** Whether a game entry is in the feed that the board hasn't shown to its end. */
export function useStoryWaits(): boolean {
  const feed = useFeed();
  const { settled } = useStoryFeed();
  return settled < (feed.at(-1)?.seq ?? 0);
}

/** The entries the story has now. While a board plays a round, the rest of the round isn't among them. */
export function useStoryFeed(): StoryFeed {
  const feed = useFeed();
  const game = useGame();
  const hold = useStoryHold((s) => s.hold);
  return useMemo(() => storyFeed(feed, hold ?? openingHold(feed, game)), [feed, hold, game]);
}

/**
 * Publishes what the story leaves out, and lifts it when the board goes.
 *
 * @param hold - What the board has played so far, stable while nothing changes, or `null` to hold nothing.
 */
export function useHoldStory(hold: StoryHold | null): void {
  const setHold = useStoryHold((s) => s.setHold);
  // Before paint, so a line never shows a frame before or after its beat.
  useLayoutEffect(() => setHold(hold), [hold, setHold]);
  useLayoutEffect(() => () => setHold(null), [setHold]);
}
