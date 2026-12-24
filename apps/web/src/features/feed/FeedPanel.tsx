import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useOrders,
  useIsReferee,
  useAlone,
  useGame,
  useNoReferee,
  partyHere,
  placeKey,
  useEncounterHeld,
  useShownGame,
  useAuthors,
  useOlderFeed,
  usePlayerView,
  useRevision,
  useRefereeLens,
  useStoryFeed,
  useStoryHold,
  useTableId,
  useTableStoreApi,
  useTableUser,
  useTextContext,
} from '@/app';
import {
  Button,
  DropdownMenu,
  EmptyState,
  Icon,
  IconButton,
  SearchInput,
  SegmentedControl,
  Spinner,
  cx,
  usePageFits,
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
import {
  currentGameStart,
  isFirstEntry,
  meetingLine,
  meetingsTold,
  roomKey,
  roomNameLookup,
  roomTextLookup,
} from './model/arrival';
import { narrateEntry } from './model/narrate';
import { rollLister, type RollsWhose } from './model/rolls';
import { writeLastSeen } from './model/storage';
import { announcementFor } from './announce';
import { useStory } from './StoryState';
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

const WHOSE_OPTIONS: SegmentedOption[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'yours', label: 'Yours' },
];

const getKey = (row: FeedRow) => row.key;
const renderRow = (row: FeedRow) => <FeedRowView row={row} />;

/**
 * The story: what the adventure says, what the game did, and what people write, with a message box when there is someone
 * to write to. It sits under the room in the page column, and in the dock's drawer on a phone. Its state is in the
 * {@link StoryProvider} above the layout.
 *
 * @param props.inTab - Whether it's in a tab named **Story**, which stands for its heading on screen.
 */
export function FeedPanel({ inTab = false }: { inTab?: boolean }) {
  const tableId = useTableId();
  const store = useTableStoreApi();
  const { entries: feed, settled, partial } = useStoryFeed();
  const me = useTableUser();
  const memberOf = useAuthors();
  const lens = useRefereeLens();
  const noReferee = useNoReferee();
  const ctx = useTextContext();
  const { loadOlder, hasOlder, loading } = useOlderFeed();
  const selfId = me?.id ?? null;

  const alone = useAlone();
  const pageFits = usePageFits();
  const story = useStory();
  const {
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
    shown,
    opened,
    wentToUnreadRef,
    unreadAfter,
    setUnreadAfter,
    seenSeq,
    jumpToUnread,
    readSeq,
    unnamed,
  } = story;
  const referee = useIsReferee();
  const seats = useOrders();
  const [insert, setInsert] = useState<{ text: string; nonce: number } | null>(null);
  const list = useRef<VirtualListHandle | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const activeFilter: FeedFilter =
    (filter === 'hidden' && !lens) || (filter === 'chat' && alone) ? 'all' : filter;

  useEffect(() => writeLastSeen(tableId, seenSeq), [tableId, seenSeq]);

  const nameOf = useCallback(
    (userId: string | null | undefined) => {
      if (userId === null || userId === undefined) return 'Someone';
      return memberOf(userId)?.name ?? 'A former member';
    },
    [memberOf],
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

  const roomNames = useMemo(() => roomNameLookup(playerView), [playerView]);
  // The room at the head of the page column shows its own text, so the story leaves that one out.
  // While a chase that took the party out of the room plays, the page still shows the room and the encounter.
  const { view: shownView } = useShownGame();
  const pageView = useEncounterHeld() ? shownView : playerView;
  const here = useMemo(() => (pageView === null ? null : partyHere(pageView)), [pageView]);
  const roomAbove =
    pageFits && here?.area != null ? placeKey(here.dungeonId, here.levelNumber, here.area.id) : null;

  // The same goes for the author's line about creatures: the encounter shows it, and then the room they stay in.
  const lineMet = pageFits && pageView?.mode === 'encounter' ? pageView.encounter?.description : undefined;
  const lineHere = pageFits ? here?.area?.groups_description : undefined;
  // An entry can arrive before the game that has its encounter, and waits for it.
  const revision = useRevision();
  const session = useGame()?.session_id ?? null;
  const searchNeedle = searchOpen ? foldText(query.trim()) : '';
  const told = meetingsTold(feed).join(' ');
  const meetingText = useMemo(() => {
    const seqs = new Set(told.split(' '));
    return (entry: GameEntry) => {
      const line = seqs.has(String(entry.seq)) ? meetingLine(entry) : null;
      if (line === null) return null;
      const found = searchNeedle !== '' && foldText(line).includes(searchNeedle);
      const waits = entry.session_id === session && entry.revision > (revision ?? 0);
      const above = line === lineMet?.trim() || line === lineHere?.trim();
      return (!above && !waits) || found ? line : null;
    };
  }, [told, lineMet, lineHere, searchNeedle, session, revision]);
  const meetingWords = useCallback(
    (entry: GameEntry) => (told.split(' ').includes(String(entry.seq)) ? meetingLine(entry) : null),
    [told],
  );

  const textOf = useCallback(
    (entry: FeedEntry) => searchText(entry, { ctx, lens, nameOf, alone: unnamed, roomText, meetingWords }),
    [ctx, lens, nameOf, unnamed, roomText, meetingWords],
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
      noReferee,
      whose,
      rollsOf,
    });
    return rowCache.reuse(built);
  }, [
    rowCache,
    feed,
    selfId,
    lens,
    noReferee,
    activeFilter,
    searchOpen,
    query,
    textOf,
    unreadAfter,
    whose,
    rollsOf,
  ]);

  const view: FeedView = useMemo(
    () => ({
      selfId,
      lens,
      ctx,
      query: searchOpen ? query : '',
      hiddenOnly: activeFilter === 'hidden',
      rollsOf: showRolls ? rollsOf : null,
      nameOf,
      alone: unnamed,
      roomText,
      roomNames,
      roomAbove,
      meetingText,
      memberOf,
      animate,
      readSeq,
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
      unnamed,
      roomText,
      roomNames,
      roomAbove,
      meetingText,
      memberOf,
      animate,
      readSeq,
    ],
  );

  // A room's text shows on its first entry, a meeting's line at the first meeting, and a search opens each text it matches,
  // so the list counts those texts in a row's height.
  const headed = !unnamed;
  const estimateSize = useMemo(() => {
    const openRoomTexts = (entry: GameEntry) =>
      entry.arrival === undefined && searchNeedle === ''
        ? []
        : narrateEntry(entry, ctx, { lens }).items.flatMap((item) => {
            const room = item.kind === 'line' ? item.line.place?.room : undefined;
            const text = room ? roomText(room, entry.seq) : null;
            if (!room || text === null) return [];
            const first = isFirstEntry(entry, room) && roomKey(room) !== roomAbove;
            return first || (searchNeedle !== '' && foldText(text).includes(searchNeedle)) ? [text] : [];
          });
    const openTexts = (entry: GameEntry) => {
      const meeting = meetingText(entry);
      return [...openRoomTexts(entry), ...(meeting === null ? [] : [meeting])];
    };
    return (row: FeedRow) => estimateRowHeight(row, { openTexts, headed });
  }, [searchNeedle, ctx, lens, roomText, roomAbove, meetingText, headed]);

  // Start at the unread divider when there is one, and go back to it when the feed is shown again.
  useEffect(() => {
    if (wentToUnreadRef.current || opened.unreadAfter === null) return;
    wentToUnreadRef.current = true;
    list.current?.scrollToKey('unread');
  }, [opened.unreadAfter, wentToUnreadRef]);
  useEffect(() => {
    if (jumpToUnread > 0) list.current?.scrollToKey('unread');
  }, [jumpToUnread]);

  const onScrollStateChange = useCallback(
    (state: ScrollState) => {
      setAtBottom(state.atBottom);
      if (state.scrollTop < LOAD_OLDER_WITHIN && hasOlder && !loading) void loadOlder();
    },
    [hasOlder, loading, loadOlder, setAtBottom],
  );

  // Announce entries from others to screen readers, without moving focus. Beside the map, the stage
  // announces arrivals in the dungeon. On a phone the story is a drawer over the map, so it reads them.
  const mapShown = pageFits;
  const [announcement, setAnnouncement] = useState('');
  const announced = useRef<{ upTo: number; after: ReadonlySet<number> }>({ upTo: settled, after: new Set() });
  useEffect(() => {
    const { upTo, after } = announced.current;
    // An entry that the board still plays waits until it is whole. What people write meanwhile is read at once.
    const whole = feed.filter((entry) => entry.seq > upTo && !after.has(entry.seq) && entry.seq !== partial);
    announced.current = {
      upTo: Math.max(upTo, settled),
      after: new Set([...after, ...whole.map((entry) => entry.seq)].filter((seq) => seq > settled)),
    };
    // The board's strip has read these out, beat by beat.
    const { spoken } = useStoryHold.getState();
    const fresh = whole.filter((entry) => !spoken.has(entry.seq));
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
          alone: unnamed,
          mapShown,
          inFight: isFightEntry(feed, entry.seq),
        }),
      )
      .filter((line): line is string => line !== null);
    if (lines.length > 0) setAnnouncement(lines.slice(-3).join(' '));
  }, [feed, settled, partial, selfId, ctx, lens, nameOf, unnamed, shown, mapShown]);

  useFeedSounds(feed, selfId);

  const newCount = atBottom
    ? 0
    : feed.filter((entry) => entry.seq > seenSeq && entry.user_id !== selfId).length;

  const filters: Array<{ value: FeedFilter; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'rolls', label: 'Rolls' },
    ...(alone ? [] : [{ value: 'chat' as const, label: 'Messages' }]),
    ...(lens ? [{ value: 'hidden' as const, label: 'Hidden from players' }] : []),
  ];
  const filterLabel = filters.find((option) => option.value === activeFilter)?.label ?? 'All';

  const onPosted = useCallback(() => {
    setUnreadAfter(null);
    requestAnimationFrame(() => list.current?.scrollToBottom());
  }, [setUnreadAfter]);

  const visibleEntries = rows.some((row) => row.type !== 'day' && row.type !== 'unread');
  const searching = searchOpen && query.trim() !== '';
  let empty: { title: string; description?: string; action?: { label: string; text: string } } | null = null;
  if (!visibleEntries) {
    if (searching) {
      empty = hasOlder
        ? { title: `No loaded entries match “${query.trim()}”` }
        : { title: `Nothing matches “${query.trim()}”` };
    } else if (activeFilter === 'rolls') {
      empty = { title: 'No rolls' };
    } else if (activeFilter === 'chat') {
      empty = { title: 'No messages' };
    } else if (activeFilter === 'hidden') {
      empty = { title: 'No referee-only entries' };
    } else if (alone) {
      empty = { title: 'No entries' };
    } else {
      empty = {
        title: 'No entries',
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
          <Icon name="flag" size={12} /> Start of the story
        </p>
      ) : null}
    </div>
  );

  return (
    <FeedViewProvider value={view}>
      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <h2 className={inTab ? 'visually-hidden' : styles.heading}>Story</h2>
          <DropdownMenu
            align="end"
            items={filters.map((option) => ({
              type: 'radio' as const,
              id: option.value,
              label: option.label,
              checked: option.value === activeFilter,
              onSelect: () => setFilter(option.value),
            }))}
            trigger={
              <Button
                size="sm"
                variant="ghost"
                iconEnd="chevron-down"
                aria-label={`Filter the story: ${filterLabel}`}
              >
                {filterLabel}
              </Button>
            }
          />
          <IconButton
            icon="search"
            label={searchOpen ? 'Close search' : 'Search the story'}
            pressed={searchOpen}
            size="sm"
            onClick={() => {
              setSearchOpen(!searchOpen);
              if (!searchOpen) requestAnimationFrame(() => searchRef.current?.focus());
              else setQuery('');
            }}
          />
        </div>
        {showRolls && !alone && (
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
              aria-label="Search the story"
              placeholder="Search the story"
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
              aria-label="Story"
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
            <button
              type="button"
              className={styles.newPill}
              onClick={() => list.current?.scrollToBottom('smooth')}
            >
              <Icon name="arrow-down" size={14} />
              {newCount === 1 ? '1 new entry' : `${newCount} new entries`}
            </button>
          )}
          {!atBottom && newCount === 0 && empty === null && (
            <button
              type="button"
              className={cx(styles.newPill, styles.jump)}
              onClick={() => list.current?.scrollToBottom('smooth')}
            >
              <Icon name="arrow-down" size={14} />
              Newest
            </button>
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
