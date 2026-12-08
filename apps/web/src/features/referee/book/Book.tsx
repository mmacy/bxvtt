/**
 * The adventure module's reading view: a header with the adventure's name, Back and Forward, the find, and on a
 * narrow module the contents button; then the contents and the page, or the find's results.
 *
 * Escape clears the find, then closes the contents sheet, and then reaches the drawer, which closes.
 */
import {
  useCallback,
  useDeferredValue,
  useEffectEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { AdventureBookFocus, AdventureBookPlace, AdventureKeyTarget } from '@/app';
import { Button, IconButton, SearchInput, cx, layout, useMediaQuery } from '@/ui';
import type { RefereeData } from '../useReferee';
import { Contents } from './Contents';
import { find, findEntries, queryTerms, type FindResult } from './find';
import { useBookHistory } from './history';
import { findPage, headingId, type Book } from './model';
import { BookPageView } from './Pages';
import { RESULTS_ID, Results, countText, resultId } from './Results';
import { BookRunning, type BookChrome } from './Running';
import { CurrentMatchProvider, drawnMatches, type CurrentMatch } from './matches';
import styles from './book.module.css';

const CONTENTS_ID = 'adventure-module-contents';

/**
 * Puts focus back on a heading that the module just focused, if something takes it away. A dialog that closed just
 * before the module opened, such as the command palette, gives focus back to what had it, and that happens after the
 * module has focused its heading. The module checks at 100, 300, and 600 ms, and stops once it has pulled focus back
 * once, or as soon as the referee presses a key or a pointer, so it never fights a choice the referee makes. It leaves no timers or listeners after the last check.
 *
 * @returns A function that stops the checks.
 */
function reclaimFocus(heading: HTMLElement, root: RefObject<HTMLElement | null>): () => void {
  const timers: number[] = [];
  const stop = () => {
    for (const timer of timers) window.clearTimeout(timer);
    timers.length = 0;
    document.removeEventListener('keydown', stop, true);
    document.removeEventListener('pointerdown', stop, true);
  };
  document.addEventListener('keydown', stop, true);
  document.addEventListener('pointerdown', stop, true);
  for (const delay of [100, 300, 600]) {
    timers.push(
      window.setTimeout(() => {
        const active = document.activeElement;
        const lost = active === null || active === document.body || !root.current?.contains(active);
        // A dialog that is still open keeps focus.
        const elsewhere = active instanceof HTMLElement && active.closest('[role="dialog"]') !== null;
        if (!heading.isConnected) stop();
        else if (lost && !elsewhere) {
          heading.focus({ preventScroll: true });
          stop();
        } else if (delay === 600) stop();
      }, delay),
    );
  }
  return stop;
}

export interface BookViewProps {
  book: Book;
  /** What the level pages' wandering blocks read. */
  data: RefereeData;
  /** Where this visit starts. */
  start: AdventureBookPlace;
  /** How far down the starting page to scroll, when it isn't an entry. */
  startScroll?: number;
  /** Where focus goes when the module opens. */
  focus: AdventureBookFocus;
  /** A place asked for while the module is open, such as from the command palette, with the request's count. */
  request?: { place: AdventureBookPlace | null; count: number };
  inputRef: RefObject<HTMLInputElement | null>;
  /**
   * Whether the module takes focus when it mounts, because it opened before its adventure loaded and the drawer has
   * already placed focus.
   */
  claimFocus?: boolean;
  /** Shows a room in the referee panel's adventure key. Only play offers it. */
  onShowInKey?: (target: AdventureKeyTarget) => void;
  /** Called when the place or its scroll changes, so play can reopen the module there. */
  onPlace?: (place: AdventureBookPlace, scroll: number) => void;
  /** Whether the module is a pane or a drawer, and the buttons only the pane has. A drawer is the default. */
  chrome?: BookChrome;
}

const DRAWER: BookChrome = { form: 'drawer' };

export function BookView({
  book,
  data,
  start,
  startScroll = 0,
  focus,
  request,
  inputRef,
  claimFocus = false,
  onShowInKey,
  onPlace,
  chrome = DRAWER,
}: BookViewProps) {
  const history = useBookHistory(start);
  const { place, index: historyIndex, go, back, forward } = history;
  const page = findPage(book, place.page) ?? book.pages[0];

  const [query, setQuery] = useState('');
  const [showingResults, setShowingResults] = useState(false);
  const [active, setActive] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [owners, setOwners] = useState<CurrentMatch[]>([]);
  // The current match's index on the page, or `null` when a result opened an entry with no match of its own, such as
  // a room found by its ID.
  const [currentMatch, setCurrentMatch] = useState<number | null>(0);
  const matchCount = owners.length;
  const shownMatch = currentMatch === null ? null : Math.min(currentMatch, Math.max(matchCount - 1, 0));
  const [titleHidden, setTitleHidden] = useState(false);
  const phone = useMediaQuery('(max-width: 639px)');

  const rootRef = useRef<HTMLDivElement>(null);
  const reclaim = useRef<(() => void) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sheetButtonRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const positions = useRef(new Map<number, number>());
  const shown = useRef<string | null>(null);
  const firstShow = useRef(true);
  // Each step that should move focus to its heading counts up, and the page turn moves focus once per count.
  // On open the drawer places focus itself, so the first page moves focus only when the module claims it.
  const [focusToken, setFocusToken] = useState(focus === 'heading' ? 1 : 0);
  const focusedToken = useRef(claimFocus ? 0 : focusToken);
  const fromResult = useRef(false);
  const scrollToMatch = useRef(false);

  const entries = useMemo(() => findEntries(book), [book]);
  const deferredQuery = useDeferredValue(query);
  const answer = useMemo(() => find(entries, deferredQuery), [entries, deferredQuery]);
  const terms = useMemo(() => queryTerms(query), [query]);
  const pageTerms = !showingResults && terms.length > 0 ? terms : undefined;
  const results = showingResults && deferredQuery.trim() !== '';
  const activeIndex = Math.min(active, Math.max(answer.results.length - 1, 0));

  /** Opens a place as a step in the history, and moves focus to its heading. */
  const navigate = useCallback(
    (target: AdventureBookPlace) => {
      setFocusToken((token) => token + 1);
      setSheetOpen(false);
      setShowingResults(false);
      go(target);
    },
    [go],
  );

  // A request to open a place while the module is open turns to it.
  const [seenRequest, setSeenRequest] = useState(request?.count);
  if (request !== undefined && request.count !== seenRequest) {
    setSeenRequest(request.count);
    if (request.place !== null) {
      setQuery('');
      navigate(request.place);
    }
  }

  // A module that opened while its adventure loaded puts focus in its find field once it has its pages.
  useEffect(() => {
    if (claimFocus && focus === 'find') inputRef.current?.focus();
  }, [claimFocus, focus, inputRef]);

  // The contents sit beside the page when the module is wide enough, and in a sheet otherwise.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const measure = () => setNarrow(root.getBoundingClientRect().width < layout.bookContentsMin);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const contentsSheet = narrow;

  // Turning a page shows it where the referee left it in this visit, or at the entry it opened at.
  useLayoutEffect(() => {
    if (results) {
      shown.current = null;
      return;
    }
    const scroller = scrollRef.current;
    if (scroller === null) return;
    // A new focus request shows the place again, so opening the place already open scrolls to it.
    const key = `${historyIndex}|${place.page}|${place.entry ?? ''}|${focusToken}`;
    if (shown.current === key) return;
    const first = firstShow.current;
    shown.current = key;
    firstShow.current = false;
    const heading = document.getElementById(headingId(place.page, place.entry));
    if (place.entry !== undefined && heading !== null) {
      scroller.scrollTop = 0;
      heading.scrollIntoView({ block: 'start' });
    } else if (fromResult.current) {
      scroller.scrollTop = 0;
    } else {
      scroller.scrollTop = positions.current.get(historyIndex) ?? (first ? startScroll : 0);
    }
    const lost =
      document.activeElement === null ||
      document.activeElement === document.body ||
      (scroller.contains(document.activeElement) && !document.activeElement.isConnected);
    const asked = focusToken !== focusedToken.current;
    focusedToken.current = focusToken;
    if (heading !== null && (asked || (!first && lost))) {
      heading.focus({ preventScroll: true });
      if (asked) {
        reclaim.current?.();
        reclaim.current = reclaimFocus(heading, rootRef);
      }
    }
  }, [results, historyIndex, place.page, place.entry, focusToken, startScroll]);

  // Read the matches the page draws, to count them and to name the current one. The page draws the current match
  // itself, from the match the module provides.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const drawn = scroller === null || results || pageTerms === undefined ? [] : drawnMatches(scroller);
    setOwners((current) => {
      const next = drawn.map(({ owner, index }) => ({ owner, index }));
      const same =
        current.length === next.length &&
        current.every((match, at) => match.owner === next[at]?.owner && match.index === next[at]?.index);
      return same ? current : next;
    });
    if (scroller === null || drawn.length === 0 || !fromResult.current) return;
    fromResult.current = false;
    // A result opens at the first match in its entry, or on its page.
    const entry =
      Array.from(scroller.querySelectorAll<HTMLElement>('[data-entry]')).find(
        (element) => element.dataset['entry'] === place.entry,
      ) ?? null;
    const inEntry = entry === null ? -1 : drawn.findIndex((match) => entry.contains(match.mark));
    setCurrentMatch(entry === null ? 0 : inEntry === -1 ? null : inEntry);
    if (place.entry === undefined) scrollToMatch.current = true;
  }, [results, pageTerms, page, place.entry, historyIndex, focusToken]);

  // Bring the current match into view after the counter moves, opening a closed section around it.
  useEffect(() => {
    if (!scrollToMatch.current) return;
    scrollToMatch.current = false;
    const mark = scrollRef.current?.querySelector<HTMLElement>('mark[data-current]');
    const closed = mark?.closest('details:not([open])');
    if (closed instanceof HTMLDetailsElement) closed.open = true;
    mark?.scrollIntoView({ block: 'center' });
  });

  // On a phone, the header names the page once its title scrolls out of view.
  useEffect(() => {
    const scroller = scrollRef.current;
    const title = scroller?.querySelector('[data-page-title]');
    if (!phone || scroller === null || title === null || title === undefined) {
      setTitleHidden(false);
      return;
    }
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => setTitleHidden(entry !== undefined && !entry.isIntersecting),
      { root: scroller },
    );
    observer.observe(title);
    return () => observer.disconnect();
  }, [phone, place.page, results]);

  /** Clears the find and puts focus in its field, since the match buttons that may have had it go away. */
  const clearFind = useCallback(() => {
    setQuery('');
    setShowingResults(false);
    setActive(0);
    setCurrentMatch(0);
    inputRef.current?.focus();
  }, [inputRef]);

  // Escape clears the find, then closes the contents sheet. The drawer closes on the next one.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const root = rootRef.current;
      if (root === null || !root.contains(document.activeElement)) return;
      if (query !== '') {
        event.preventDefault();
        event.stopPropagation();
        clearFind();
      } else if (sheetOpen) {
        event.preventDefault();
        event.stopPropagation();
        setSheetOpen(false);
        sheetButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [query, sheetOpen, clearFind]);

  // The sheet takes focus at its current page when it opens.
  useEffect(() => {
    if (!sheetOpen) return;
    const sheet = sheetRef.current;
    const target =
      sheet?.querySelector<HTMLElement>('a[aria-current="page"]') ?? sheet?.querySelector<HTMLElement>('a');
    target?.focus();
  }, [sheetOpen]);

  // Keep the active result in view as the arrow keys move it.
  useEffect(() => {
    if (results) document.getElementById(resultId(activeIndex))?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, results]);

  // Play remembers the place.
  const rememberPlace = useEffectEvent((at: string, scroll: number) => onPlace?.({ page: at }, scroll));
  useEffect(() => {
    rememberPlace(place.page, scrollRef.current?.scrollTop ?? 0);
  }, [place.page]);
  const saveTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const choose = (result: FindResult) => {
    fromResult.current = true;
    navigate(result.entry.place);
  };

  const onFindKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Once a result is open, Enter and Shift+Enter move between the matches on the page.
    if (!results && event.key === 'Enter' && pageTerms !== undefined) {
      event.preventDefault();
      moveMatch(event.shiftKey ? -1 : 1);
      return;
    }
    if (!results || answer.results.length === 0) return;
    const count = answer.results.length;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((activeIndex + 1) % count);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((activeIndex - 1 + count) % count);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(count - 1);
    } else if (event.key === 'Enter') {
      const result = answer.results[activeIndex];
      if (result !== undefined) {
        event.preventDefault();
        choose(result);
      }
    }
  };

  const onBookKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      back();
    } else if (event.altKey && event.key === 'ArrowRight') {
      event.preventDefault();
      forward();
    }
  };

  const moveMatch = (step: number) => {
    if (matchCount === 0) return;
    scrollToMatch.current = true;
    // With no current match, Next goes to the first and Previous to the last.
    const from = shownMatch ?? (step > 0 ? -1 : matchCount);
    setCurrentMatch((from + step + matchCount) % matchCount);
  };

  const jump = useCallback(
    (entry: string) => {
      const heading = document.getElementById(headingId(place.page, entry));
      heading?.scrollIntoView({ block: 'start' });
      heading?.focus({ preventScroll: true });
    },
    [place.page],
  );

  const counting = pageTerms !== undefined && matchCount > 0;
  const current: CurrentMatch | null = counting && shownMatch !== null ? (owners[shownMatch] ?? null) : null;
  const running = phone && titleHidden && page !== undefined ? page.title : book.name;
  const listOpen = results && answer.results.length > 0;

  return (
    <div ref={rootRef} className={cx(styles.book, narrow && styles.narrow)} onKeyDown={onBookKeyDown}>
      <div className={cx(styles.head, chrome.form === 'pane' && styles.paneHead)}>
        <BookRunning title={running} chrome={chrome} />
        <div className={styles.tools}>
          <IconButton
            icon="arrow-left"
            label="Back"
            tooltip="Back to the previous page"
            shortcut={['Alt', 'Left']}
            variant="ghost"
            disabled={!history.canGoBack}
            disabledReason="This is the first page you opened, so there's no page to go back to."
            onClick={back}
          />
          <IconButton
            icon="arrow-right"
            label="Forward"
            tooltip="Forward to the page you came back from"
            shortcut={['Alt', 'Right']}
            variant="ghost"
            disabled={!history.canGoForward}
            disabledReason="You haven't gone back, so there's no page to go forward to."
            onClick={forward}
          />
          <SearchInput
            ref={inputRef}
            wrapperClassName={styles.search}
            className={styles.searchInput}
            placeholder="Find in this adventure"
            aria-label="Find in the adventure module"
            clearLabel="Clear"
            role="combobox"
            aria-expanded={listOpen}
            aria-controls={listOpen ? RESULTS_ID : undefined}
            aria-activedescendant={listOpen ? resultId(activeIndex) : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onValueChange={(value) => {
              setQuery(value);
              setShowingResults(value.trim() !== '');
              setActive(0);
              setCurrentMatch(0);
              // "Clear" goes away as the field empties, so focus stays in the field.
              if (value === '') inputRef.current?.focus();
            }}
            onKeyDown={onFindKeyDown}
          />
        </div>
        <div className={styles.row}>
          {contentsSheet ? (
            <Button
              ref={sheetButtonRef}
              variant="secondary"
              size="sm"
              aria-haspopup="true"
              aria-expanded={sheetOpen}
              aria-controls={sheetOpen ? CONTENTS_ID : undefined}
              onClick={() => setSheetOpen((open) => !open)}
            >
              Contents
            </Button>
          ) : (
            <span />
          )}
          <div role="status" className={styles.row}>
            {counting && shownMatch !== null && (
              <>
                <span className={styles.matchCount} aria-hidden="true">
                  <b>{shownMatch + 1}</b> of <b>{matchCount}</b> on this page
                </span>
                <span className="visually-hidden">{`Match ${shownMatch + 1} of ${matchCount} on this page`}</span>
              </>
            )}
          </div>
          {counting && (
            <span className={styles.matchButtons}>
              <IconButton
                icon="chevron-up"
                label="Previous match"
                size="sm"
                variant="ghost"
                onClick={() => moveMatch(-1)}
              />
              <IconButton
                icon="chevron-down"
                label="Next match"
                size="sm"
                variant="ghost"
                onClick={() => moveMatch(1)}
              />
            </span>
          )}
        </div>
        <p role="status" className="visually-hidden">
          {results ? countText(answer, deferredQuery) : ''}
        </p>
      </div>
      <div className={styles.body}>
        {(!contentsSheet || sheetOpen) && (
          <Contents
            ref={sheetRef}
            id={CONTENTS_ID}
            book={book}
            place={place}
            onGo={navigate}
            sheet={contentsSheet}
          />
        )}
        {results ? (
          <div className={styles.scroll} data-testid="adventure-module-results">
            <Results
              answer={answer}
              query={deferredQuery}
              terms={queryTerms(deferredQuery)}
              active={activeIndex}
              onHover={setActive}
              onChoose={choose}
            />
          </div>
        ) : (
          <div
            ref={scrollRef}
            className={styles.scroll}
            data-keep-scroll=""
            tabIndex={-1}
            onScroll={(event) => {
              const top = event.currentTarget.scrollTop;
              positions.current.set(historyIndex, top);
              window.clearTimeout(saveTimer.current);
              saveTimer.current = window.setTimeout(() => onPlace?.({ page: place.page }, top), 250);
            }}
          >
            {page !== undefined && (
              <CurrentMatchProvider value={current}>
                <BookPageView
                  book={book}
                  page={page}
                  terms={pageTerms}
                  data={data}
                  onGo={navigate}
                  onJump={jump}
                  onShowInKey={onShowInKey}
                />
              </CurrentMatchProvider>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
