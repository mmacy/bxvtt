import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useOrders,
  useIsReferee,
  usePreferences,
  useFeed,
  useMembers,
  useOlderFeed,
  usePlayerView,
  useRefereeLens,
  useTableId,
  useTableStoreApi,
  useTableUser,
  useTextContext,
} from '@/app';
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  SearchInput,
  SegmentedControl,
  Spinner,
  Tooltip,
  breakpoints,
  cx,
  useMediaQuery,
  type SegmentedOption,
} from '@/ui';
import { isFightEntry } from '../combat/fight';
import {
  buildRows,
  estimateRowHeight,
  foldText,
  RowCache,
  type FeedFilter,
  type FeedRow,
} from './model/rows';
import { currentGameStart, roomTextLookup } from './model/arrival';
import { narrateEntry } from './model/narrate';
import { rollLister, type RollsWhose } from './model/rolls';
import { readLastSeen, writeLastSeen } from './model/storage';
import { announcementFor } from './announce';
import { usePageVisible } from './usePageVisible';
import { useFeedSounds } from './sounds';
import { searchText } from './search';
import { FeedRowView } from './FeedRows';
import { FeedViewProvider, type FeedView } from './FeedView';
import { Composer } from './Composer';
import { VirtualList, type ScrollState, type VirtualListHandle } from './VirtualList';
import styles from './feed.module.css';

/** How close to the top, in pixels, starts loading older entries. */
const LOAD_OLDER_WITHIN = 600;
/** How long after it was written a roll still tumbles when it arrives. */
const FRESH_MS = 15_000;

const FILTER_EMPTY: Record<FeedFilter, { title: string; description: string }> = {
  all: { title: '', description: '' },
  chat: { title: 'No messages yet', description: 'Chat messages and whispers appear here.' },
  rolls: { title: 'No dice rolls yet', description: 'Open the dice tray or type /roll 1d20.' },
  game: {
    title: 'No game events yet',
    description: 'Party actions and game events appear here during play.',
  },
  hidden: {
    title: 'No referee-only entries yet',
    description: 'Secret rolls and referee-only events appear here.',
  },
};

const WHOSE_OPTIONS: SegmentedOption[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'yours', label: 'Yours' },
];

const getKey = (row: FeedRow) => row.key;
const estimateClosed = (row: FeedRow) => estimateRowHeight(row);
const renderRow = (row: FeedRow) => <FeedRowView row={row} />;

/** The feed tab of the dock: chat, whispers, dice rolls, and the game log, with a message box. */
export function FeedPanel() {
  const tableId = useTableId();
  const store = useTableStoreApi();
  const feed = useFeed();
  const me = useTableUser();
  const members = useMembers();
  const lens = useRefereeLens();
  const ctx = useTextContext();
  const { loadOlder, hasOlder, loading } = useOlderFeed();
  const selfId = me?.id ?? null;

  const [filter, setFilter] = useState<FeedFilter>('all');
  const [whose, setWhose] = useState<RollsWhose>('everyone');
  const referee = useIsReferee();
  const seats = useOrders();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [atBottom, setAtBottom] = useState(true);
  const [insert, setInsert] = useState<{ text: string; nonce: number } | null>(null);
  const list = useRef<VirtualListHandle | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const activeFilter: FeedFilter = filter === 'hidden' && !lens ? 'all' : filter;

  // The newest entry when the panel opened. Rolls after it tumble, and the unread divider starts from the last
  // entry the reader saw before.
  const [opened] = useState(() => {
    const last = store.getState().feed.at(-1)?.seq ?? 0;
    const seen = readLastSeen(tableId);
    const unread = store
      .getState()
      .feed.some((entry) => seen !== null && entry.seq > seen && entry.user_id !== selfId);
    return { last, unreadAfter: unread ? seen : null };
  });
  const [unreadAfter, setUnreadAfter] = useState<number | null>(opened.unreadAfter);
  const lastSeq = feed.at(-1)?.seq ?? 0;
  // The dock keeps the feed mounted behind other tabs, so the feed counts as read only while someone can see it.
  const compact = useMediaQuery(`(max-width: ${breakpoints.tablet - 1}px)`);
  const tabShown = usePreferences((s) => s.dockTab === 'feed' && (compact || !s.dockCollapsed));
  const pageVisible = usePageVisible();
  const shown = tabShown && pageVisible;
  // The newest entry the reader has had in view at the bottom of the list.
  const [seenSeq, setSeenSeq] = useState(lastSeq);
  if (shown && atBottom && seenSeq !== lastSeq) setSeenSeq(lastSeq);
  // When the feed is hidden, its old divider goes, and entries that arrive meanwhile get a new one.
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

  useEffect(() => writeLastSeen(tableId, seenSeq), [tableId, seenSeq]);

  const memberMap = useMemo(() => new Map(members.map((member) => [member.user_id, member])), [members]);
  const nameOf = useCallback(
    (userId: string | null | undefined) => {
      if (userId === null || userId === undefined) return 'Someone';
      return memberMap.get(userId)?.name ?? 'A former member';
    },
    [memberMap],
  );
  // Only a game with no referee has words for a person who plays alone.
  const alone = ctx.noReferee === true && members.length === 1;
  const memberOf = useCallback(
    (userId: string | null | undefined) => (userId ? (memberMap.get(userId) ?? null) : null),
    [memberMap],
  );
  const animate = useCallback(
    (seq: number) => {
      if (seq <= opened.last) return false;
      const entry = store.getState().feed.find((item) => item.seq === seq);
      return entry !== undefined && Date.now() - Date.parse(entry.created_at) < FRESH_MS;
    },
    [opened.last, store],
  );

  // A room line's detail reads the room's text from the player view, for the entries of the current game.
  const playerView = usePlayerView();
  const gameStart = useMemo(() => currentGameStart(feed), [feed]);
  const roomText = useMemo(() => roomTextLookup(playerView, gameStart), [playerView, gameStart]);

  const textOf = useCallback(
    (entry: FeedEntry) => searchText(entry, { ctx, lens, nameOf, alone, roomText }),
    [ctx, lens, nameOf, alone, roomText],
  );
  // The engine rolls of each game entry, worked out once per entry while the reader stays the same.
  const rollsOf = useMemo(
    // With the lens off, a referee's rolls are those of the characters they play, as a player's are: the ones in
    // their seats and the ones nobody plays, but no monster's.
    () =>
      rollLister(ctx, lens, whose, {
        userId: selfId,
        referee: lens,
        playsEmptySeats: referee,
        seats: seats ?? [],
      }),
    [ctx, lens, whose, selfId, referee, seats],
  );
  const showRolls = activeFilter === 'rolls';

  const [rowCache] = useState(() => new RowCache());
  const rows = useMemo(() => {
    const built = buildRows(feed, {
      selfId,
      lens,
      filter: activeFilter,
      query: searchOpen ? query : '',
      textOf,
      unreadAfter,
      now: new Date(),
      whose,
      rollsOf,
    });
    return rowCache.reuse(built);
  }, [rowCache, feed, selfId, lens, activeFilter, searchOpen, query, textOf, unreadAfter, whose, rollsOf]);

  const view: FeedView = useMemo(
    () => ({
      selfId,
      lens,
      ctx,
      query: searchOpen ? query : '',
      hiddenOnly: activeFilter === 'hidden',
      rollsOf: showRolls ? rollsOf : null,
      nameOf,
      alone,
      roomText,
      memberOf,
      animate,
    }),
    [
      selfId,
      lens,
      ctx,
      searchOpen,
      query,
      activeFilter,
      showRolls,
      rollsOf,
      nameOf,
      alone,
      roomText,
      memberOf,
      animate,
    ],
  );

  // A search opens each room text it matches, so the list counts those texts in a row's height.
  const searchNeedle = searchOpen ? foldText(query.trim()) : '';
  const estimateSize = useMemo(() => {
    if (searchNeedle === '') return estimateClosed;
    const openRoomTexts = (entry: GameEntry) =>
      narrateEntry(entry, ctx, { lens }).items.flatMap((item) => {
        const room = item.kind === 'line' ? item.line.place?.room : undefined;
        const text = room ? roomText(room, entry.seq) : null;
        return text !== null && foldText(text).includes(searchNeedle) ? [text] : [];
      });
    return (row: FeedRow) => estimateRowHeight(row, { openRoomTexts });
  }, [searchNeedle, ctx, lens, roomText]);

  // Start at the unread divider when there is one, and go back to it when the feed is shown again.
  const startedAtUnread = useRef(false);
  useEffect(() => {
    if (startedAtUnread.current || opened.unreadAfter === null) return;
    startedAtUnread.current = true;
    list.current?.scrollToKey('unread');
  }, [opened.unreadAfter]);
  useEffect(() => {
    if (jumpToUnread > 0) list.current?.scrollToKey('unread');
  }, [jumpToUnread]);

  const onScrollStateChange = useCallback(
    (state: ScrollState) => {
      setAtBottom(state.atBottom);
      if (state.scrollTop < LOAD_OLDER_WITHIN && hasOlder && !loading) void loadOlder();
    },
    [hasOlder, loading, loadOlder],
  );

  // Announce entries from others to screen readers, without moving focus. Beside the map, the scene panel
  // announces arrivals in the dungeon. In the compact layout the feed is a drawer over the map, so it reads them.
  const mapShown = !compact;
  const [announcement, setAnnouncement] = useState('');
  const announced = useRef(lastSeq);
  useEffect(() => {
    const fresh = feed.filter((entry) => entry.seq > announced.current);
    announced.current = Math.max(announced.current, lastSeq);
    // A hidden feed stays quiet. The dock's tab shows the count of new entries instead.
    if (!shown) return;
    const lines = fresh
      .filter((entry) => entry.user_id !== selfId)
      .map((entry) =>
        announcementFor(entry, {
          ctx,
          lens,
          selfId,
          nameOf,
          alone,
          mapShown,
          inFight: isFightEntry(feed, entry.seq),
        }),
      )
      .filter((line): line is string => line !== null);
    if (lines.length > 0) setAnnouncement(lines.slice(-3).join(' '));
  }, [feed, lastSeq, selfId, ctx, lens, nameOf, alone, shown, mapShown]);

  useFeedSounds(feed, selfId);

  const newCount = atBottom
    ? 0
    : feed.filter((entry) => entry.seq > seenSeq && entry.user_id !== selfId).length;

  const filterOptions: SegmentedOption[] = [
    { value: 'all', label: 'All' },
    { value: 'chat', label: 'Chat' },
    { value: 'rolls', label: 'Rolls' },
    { value: 'game', label: 'Game' },
    ...(lens
      ? [{ value: 'hidden', label: 'Hidden from players', icon: 'eye-off' as const, iconOnly: true }]
      : []),
  ];

  const onPosted = useCallback(() => {
    setUnreadAfter(null);
    requestAnimationFrame(() => list.current?.scrollToBottom());
  }, []);

  const visibleEntries = rows.some((row) => row.type !== 'day' && row.type !== 'unread');
  const searching = searchOpen && query.trim() !== '';
  let empty: { title: string; description: string; action?: { label: string; text: string } } | null = null;
  if (!visibleEntries) {
    if (searching) {
      empty = {
        title: 'No matching entries',
        description: hasOlder
          ? `No loaded entries match “${query.trim()}”. Load older entries to search further back.`
          : `No feed entries match “${query.trim()}”.`,
      };
    } else if (activeFilter === 'rolls' && whose === 'yours') {
      empty = {
        title: 'None of your rolls yet',
        description: lens
          ? 'Rolls you make and rolls for the monsters show here.'
          : 'Rolls you make and rolls for your characters show here.',
      };
    } else if (activeFilter !== 'all') {
      empty = FILTER_EMPTY[activeFilter];
    } else {
      empty = {
        title: 'No entries yet',
        description:
          'Chat messages, dice rolls, and game events appear here. Send a message or roll a die to begin.',
        action: { label: 'Roll a d20', text: '/roll 1d20 ' },
      };
    }
  }

  const header = (
    <div className={styles.listStart}>
      {hasOlder ? (
        <Button variant="ghost" size="sm" icon="arrow-up" loading={loading} onClick={() => void loadOlder()}>
          Load older entries
        </Button>
      ) : visibleEntries ? (
        <p className={styles.beginning}>
          <Icon name="flag" size={12} /> Start of feed
        </p>
      ) : null}
    </div>
  );

  return (
    <FeedViewProvider value={view}>
      <div className={styles.panel}>
        {/* The panel's heading, named as its tab, so the headings on the feed's arrival sheets sit under it. */}
        <h2 className="visually-hidden">Feed</h2>
        <div className={styles.toolbar}>
          <SegmentedControl
            aria-label="Filter feed"
            size="sm"
            options={filterOptions}
            value={activeFilter}
            onValueChange={(value) => setFilter(value as FeedFilter)}
            className={styles.filters}
          />
          <IconButton
            icon="search"
            label={searchOpen ? 'Close search' : 'Search feed'}
            pressed={searchOpen}
            size="sm"
            onClick={() => {
              setSearchOpen((open) => !open);
              if (!searchOpen) requestAnimationFrame(() => searchRef.current?.focus());
              else setQuery('');
            }}
          />
        </div>
        {showRolls && (
          <div className={styles.whose}>
            <SegmentedControl
              aria-label="Whose rolls"
              size="sm"
              options={WHOSE_OPTIONS}
              value={whose}
              onValueChange={(value) => setWhose(value as RollsWhose)}
            />
          </div>
        )}
        {searchOpen && (
          <div className={styles.search}>
            <SearchInput
              ref={searchRef}
              size="sm"
              value={query}
              onValueChange={setQuery}
              aria-label="Search loaded entries"
              placeholder="Search loaded entries"
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query === '') {
                  setSearchOpen(false);
                }
              }}
            />
            {searching && countMatches(rows) > 0 && (
              <p className={styles.searchCount} aria-live="polite">
                {countMatches(rows)} {countMatches(rows) === 1 ? 'match' : 'matches'}
                {hasOlder ? ' in the loaded entries' : ''}
              </p>
            )}
          </div>
        )}
        <div className={styles.listWrap}>
          {empty !== null ? (
            <div className={styles.empty}>
              {header}
              <EmptyState
                icon={searching ? 'search' : 'feed'}
                size="compact"
                title={empty.title}
                description={empty.description}
                action={
                  empty.action ? (
                    <Button
                      size="sm"
                      icon="dice"
                      tooltip="Start a d20 roll in the message box"
                      onClick={() => setInsert({ text: empty?.action?.text ?? '', nonce: Date.now() })}
                    >
                      {empty.action.label}
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <VirtualList
              ref={list}
              className={styles.list}
              items={rows}
              getKey={getKey}
              estimateSize={estimateSize}
              renderItem={renderRow}
              followOutput
              onScrollStateChange={onScrollStateChange}
              header={header}
              tabIndex={0}
              aria-label="Feed entries"
              role="region"
              aria-busy={loading}
            />
          )}
          {loading && empty === null && (
            <div className={styles.loadingOlder} aria-hidden="true">
              <Spinner size={14} label="" />
            </div>
          )}
          {newCount > 0 && (
            <Tooltip content="Jump to the newest entries">
              <button
                type="button"
                className={styles.newPill}
                onClick={() => list.current?.scrollToBottom('smooth')}
              >
                <Icon name="arrow-down" size={14} />
                {newCount === 1 ? '1 new entry' : `${newCount} new entries`}
              </button>
            </Tooltip>
          )}
          {!atBottom && newCount === 0 && empty === null && (
            <Tooltip content="Jump to the newest entry">
              <button
                type="button"
                className={cx(styles.newPill, styles.jump)}
                onClick={() => list.current?.scrollToBottom('smooth')}
              >
                <Icon name="arrow-down" size={14} />
                Newest
              </button>
            </Tooltip>
          )}
        </div>
        <Composer onPosted={onPosted} insert={insert} />
        <div className="visually-hidden" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </div>
    </FeedViewProvider>
  );
}

function countMatches(rows: readonly FeedRow[]): number {
  return rows.reduce((sum, row) => {
    switch (row.type) {
      case 'messages':
      case 'command':
        return sum + row.entries.length;
      case 'system':
        return sum + 1;
      default:
        return sum;
    }
  }, 0);
}
