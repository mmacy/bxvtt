/**
 * The state of the story that outlives its panel: the filter, the search, and how far the reader has read. The play
 * screen keeps it above the layout, because the panel leaves the page on a phone whenever its tab closes, and because a
 * hidden story still counts what arrives.
 */
import { createContext, useContext, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { FeedEntry } from '@bxvtt/shared/protocol';
import {
  useAlone,
  useAwayPeople,
  useReaderInput,
  useRefereeLens,
  useStoryFeed,
  useTableId,
  useTableStoreApi,
  useTableUser,
} from '@/app';
import { movementSteps } from './model/narrate';
import { isEntryVisible, type FeedFilter } from './model/rows';
import type { RollsWhose } from './model/rolls';
import { readLastSeen } from './model/storage';
import { usePageVisible } from './usePageVisible';

/** What arrived while the story was hidden, by kind. */
export interface UnreadStory {
  /** What the game did, and people who came and went. */
  entries: number;
  /** Chat, whispers, and rolls by hand. */
  messages: number;
}

export interface Story {
  filter: FeedFilter;
  setFilter: (filter: FeedFilter) => void;
  whose: RollsWhose;
  setWhose: (whose: RollsWhose) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
  /** Whether the list is at its newest entry. */
  atBottom: boolean;
  setAtBottom: (atBottom: boolean) => void;
  /** Whether the play screen has the story in view. */
  visible: boolean;
  /** Whether someone can see the story now: it's in view, and so is the browser tab. */
  shown: boolean;
  /** The newest entry when the play screen opened, and the entry the reader had read up to before that. */
  opened: { last: number; unreadAfter: number | null };
  /** Whether the list has gone to the entries that were unread when the play screen opened. */
  wentToUnreadRef: RefObject<boolean>;
  /** The `seq` that the divider for new entries follows, or `null` for no divider. */
  unreadAfter: number | null;
  setUnreadAfter: (seq: number | null) => void;
  /** The newest entry the reader has had in view at the bottom of the list. */
  seenSeq: number;
  /** Goes up each time the story shows again with entries the reader hasn't seen. */
  jumpToUnread: number;
  /**
   * The newest entry at the reader's last input. Every later one wears the brass rule. An input while the board plays a
   * round leaves the round's rule on.
   */
  readSeq: number;
  unread: UnreadStory;
  /** Whether the story names nobody, because one person has always had a game with no referee to themselves. */
  unnamed: boolean;
}

const StoryContext = createContext<Story | null>(null);

/** The story's state, from the {@link StoryProvider} around the play screen. */
export function useStory(): Story {
  const story = useContext(StoryContext);
  if (story === null) throw new Error('The story rendered outside its provider.');
  return story;
}

/** Whether the story is on screen, so what an act did can be read there. */
export function useStoryShown(): boolean {
  return useContext(StoryContext)?.shown ?? false;
}

/**
 * Whether the story names nobody: one person has always had a game with no referee to themselves. It keeps names once a
 * second person has been in the game, whether they are still there or not.
 */
function useUnnamed(): boolean {
  const alone = useAlone();
  const selfId = useTableUser()?.id ?? null;
  const { entries: feed } = useStoryFeed();
  return useMemo(
    () =>
      alone &&
      !feed.some(
        (entry) =>
          (entry.user_id !== null && entry.user_id !== selfId) ||
          (entry.kind === 'system' && entry.code === 'member_joined' && entry.params.user_id !== selfId),
      ),
    [alone, feed, selfId],
  );
}

/** Whether an entry tells a person who was away something: what someone else did or wrote, and not their own return. */
function isNewsFor(entry: FeedEntry, selfId: string | null): boolean {
  return entry.user_id !== selfId && !(entry.kind === 'system' && entry.params.user_id === selfId);
}

/** Holds the story's state around the play screen. `visible` is whether the screen has the story in view. */
export function StoryProvider({ visible, children }: { visible: boolean; children: ReactNode }) {
  const tableId = useTableId();
  const store = useTableStoreApi();
  // While the board plays a round, the story has only what the board has shown.
  const { entries: feed, settled: lastSeq, partial } = useStoryFeed();
  const lens = useRefereeLens();
  const alone = useAlone();
  const selfId = useTableUser()?.id ?? null;
  const unnamed = useUnnamed();
  const pageVisible = usePageVisible();
  const shown = visible && pageVisible;

  const [filter, setFilter] = useState<FeedFilter>('all');
  const [whose, setWhose] = useState<RollsWhose>('everyone');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [atBottom, setAtBottom] = useState(true);
  const wentToUnreadRef = useRef(false);

  // The newest entry when the screen opened. Rolls after it tumble, and the unread divider starts from the last entry
  // the reader saw before.
  const [opened] = useState(() => {
    const loaded = store.getState().feed;
    const seen = readLastSeen(tableId);
    const unread = loaded.some((entry) => seen !== null && entry.seq > seen && entry.user_id !== selfId);
    return { last: loaded.at(-1)?.seq ?? 0, unreadAfter: unread ? seen : null };
  });
  const [unreadAfter, setUnreadAfter] = useState<number | null>(opened.unreadAfter);
  const [seenSeq, setSeenSeq] = useState(lastSeq);
  if (shown && atBottom && seenSeq !== lastSeq) setSeenSeq(lastSeq);
  // When the story is hidden, its old divider goes, and entries that arrive meanwhile get a new one.
  const [wasShown, setWasShown] = useState(shown);
  const [jumpToUnread, setJumpToUnread] = useState(0);
  if (shown !== wasShown) {
    setWasShown(shown);
    if (!shown && atBottom) setUnreadAfter(null);
    if (shown && lastSeq > seenSeq) setJumpToUnread((n) => n + 1);
  }
  // A divider for entries that arrive while the reader is scrolled up or looking elsewhere.
  if ((!atBottom || !shown) && unreadAfter === null && lastSeq > seenSeq) {
    if (feed.some((entry) => entry.seq > seenSeq && entry.user_id !== selfId)) setUnreadAfter(seenSeq);
  }

  // A person who was away had the story in front of them with nobody reading it, so on their return the divider goes where
  // they left: after the notice that they are away.
  const away = useAwayPeople().some((person) => person.user_id === selfId);
  const [wasAway, setWasAway] = useState(away);
  if (away !== wasAway) {
    setWasAway(away);
    if (!away) {
      const left = feed.findLast(
        (entry) => entry.kind === 'system' && entry.code === 'member_away' && entry.params.user_id === selfId,
      );
      if (left !== undefined && feed.some((entry) => entry.seq > left.seq && isNewsFor(entry, selfId)))
        setUnreadAfter(left.seq);
    }
  }

  const [readSeq, setReadSeq] = useState(lastSeq);
  // The feed's first page can arrive after the screen, and nothing in it is news.
  const [hadFeed, setHadFeed] = useState(feed.length > 0);
  if (!hadFeed && feed.length > 0) {
    setHadFeed(true);
    setReadSeq(lastSeq);
  }
  useReaderInput(
    (seen = lastSeq) => {
      // A hidden story keeps its marks for when the reader comes to it.
      if (shown) setReadSeq(seen);
    },
    () => lastSeq,
  );

  const unread = useMemo<UnreadStory>(() => {
    if (shown) return { entries: 0, messages: 0 };
    let entries = 0;
    let messages = 0;
    for (const entry of feed) {
      // Alone, every entry is the reader's own, so what the game did counts.
      if (entry.seq <= seenSeq || entry.seq === partial || (!alone && entry.user_id === selfId)) continue;
      if (!isEntryVisible(entry, selfId, lens)) continue;
      if (entry.kind === 'chat' || entry.kind === 'roll') messages += 1;
      else if (!alone || entry.kind !== 'game' || movementSteps(entry, lens) === null) entries += 1;
    }
    return { entries, messages };
  }, [shown, feed, partial, seenSeq, selfId, lens, alone]);

  const story = useMemo<Story>(
    () => ({
      filter,
      setFilter,
      whose,
      setWhose,
      searchOpen,
      setSearchOpen,
      query,
      setQuery,
      atBottom,
      setAtBottom,
      visible,
      shown,
      opened,
      wentToUnreadRef,
      unreadAfter,
      setUnreadAfter,
      seenSeq,
      jumpToUnread,
      readSeq,
      unread,
      unnamed,
    }),
    [
      filter,
      whose,
      searchOpen,
      query,
      atBottom,
      visible,
      shown,
      opened,
      unreadAfter,
      seenSeq,
      jumpToUnread,
      readSeq,
      unread,
      unnamed,
    ],
  );
  return <StoryContext.Provider value={story}>{children}</StoryContext.Provider>;
}
