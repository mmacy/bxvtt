/**
 * The adventure module on the play screen. The play screen mounts it only for a referee with the lens on, so a
 * player's browser never loads it and never receives the document. It owns the module's shortcut and its command
 * palette entries, and it reopens the module where the referee left it at this table.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  adventureBookPage,
  useAction,
  holdAdventureBook,
  useAdventureBook,
  useAdventureKeyRequest,
  useAdventureDocument,
  useCurrentUser,
  useShortcut,
  useTableId,
  useTableStore,
  usePreferences,
  type AdventureBookPlace,
  type AdventureKeyTarget,
} from '@/app';
import { useRefereeData } from '../useReferee';
import { BookDrawer } from './BookDrawer';
import { BookReader } from './BookReader';
import { bookHost, BookSlot, focusInBook, useBookHostAttached } from './host';
import { ADVENTURE_MODULE_ICON } from './icon';
import { usePlayPane } from './pane';
import type { BookChrome } from './Running';
import { buildBook, findPage, qualifiedLevelLabel, type Book, type BookPage } from './model';
import { adventureHasBook, text } from './offered';
import { placeKey, readPlace, writePlace, type StoredPlace } from './place';

const GROUP = 'Adventure module';

/** Puts focus on the dock's selected tab, for a referee whose lens turned off while focus was in the module. */
function focusDock(): void {
  document
    .querySelector<HTMLElement>(
      '[role="tablist"][aria-label="Table panels"] [role="tab"][aria-selected="true"]',
    )
    ?.focus();
}

/** A command palette entry that opens one page or entry of the module. */
function PageAction({
  id,
  label,
  keywords,
  place,
}: {
  id: string;
  label: string;
  keywords?: string[];
  place: AdventureBookPlace;
}) {
  const openInPlay = useAdventureBook((s) => s.openInPlay);
  useAction({ id: `adventureModule.${id}`, label, group: GROUP, keywords, run: () => openInPlay(place) });
  return null;
}

/** The palette entries for the module's sections, NPCs and factions, dungeons, and levels (B-09 to B-13). */
function PageActions({ book }: { book: Book }) {
  const entries: Array<{ id: string; label: string; keywords?: string[]; place: AdventureBookPlace }> = [];
  for (const page of book.pages) {
    entriesFor(book, page, entries);
  }
  return (
    <>
      {entries.map((entry) => (
        <PageAction key={entry.id} {...entry} />
      ))}
    </>
  );
}

function entriesFor(
  book: Book,
  page: BookPage,
  entries: Array<{ id: string; label: string; keywords?: string[]; place: AdventureBookPlace }>,
): void {
  switch (page.kind) {
    case 'section':
      entries.push({
        id: page.id,
        label: page.secondary === null ? page.label : `${page.label}: ${page.secondary}`,
        place: { page: page.id },
      });
      break;
    case 'roster':
      page.roster.forEach((person, index) => {
        const entry = `roster:${person.id}`;
        entries.push({
          id: `${entry}:${index}`,
          label: text(person.name),
          keywords: [text(person.kind) === 'faction' ? 'faction' : 'npc'],
          place: { page: page.id, entry },
        });
      });
      break;
    case 'dungeon':
      entries.push({ id: page.id, label: page.label, place: { page: page.id } });
      break;
    case 'level':
      entries.push({
        id: page.id,
        label: qualifiedLevelLabel(book.adventure, page.dungeon, page.level),
        keywords: [text(page.dungeon.name)].filter((name) => name !== ''),
        place: { page: page.id },
      });
      break;
    default:
      break;
  }
}

/** The shortcut and the main palette entry, while the game's adventure has a module or is still loading. */
function BookCommands() {
  const toggleInPlay = useAdventureBook((s) => s.toggleInPlay);
  const openInPlay = useAdventureBook((s) => s.openInPlay);
  useShortcut({
    id: 'referee.adventureModule',
    keys: 'shift+m',
    label: 'Open or close the adventure module',
    group: 'Referee',
    run: () => toggleInPlay(),
  });
  useAction({
    id: 'referee.adventureModule',
    label: 'Open the adventure module',
    group: 'Referee',
    icon: ADVENTURE_MODULE_ICON,
    shortcut: 'shift+m',
    run: () => openInPlay(),
  });
  return null;
}

export default function PlayBook() {
  const data = useRefereeData();
  const { retry, error: loadError } = useAdventureDocument({ retryControl: true });
  const tableId = useTableId();
  const userId = useCurrentUser()?.id ?? null;
  const adventureKey = useTableStore((s) => placeKey(s.game));
  const gameName = useTableStore((s) => s.game?.adventure_name ?? '');
  const open = useAdventureBook((s) => s.open && s.screen === 'play');
  const requested = useAdventureBook((s) => s.place);
  const focus = useAdventureBook((s) => s.focus);
  const request = useAdventureBook((s) => s.request);
  const close = useAdventureBook((s) => s.close);

  const book = useMemo(
    () => (data.adventure !== null && adventureHasBook(data.adventure) ? buildBook(data.adventure) : null),
    [data.adventure],
  );
  // The module is on offer while the adventure loads or failed to load, so the referee can open it and try again.
  const offered = book !== null || data.adventureLoading || data.adventureError !== null;

  // Leaving the play screen, or turning off the lens, closes the module with no notice.
  useEffect(() => holdAdventureBook('play'), []);
  useEffect(() => {
    if (!offered && open) close();
  }, [offered, open, close]);

  // Where this visit starts: the place asked for, or where the referee left the module, or the overview.
  // The stored place is read when the module opens, and again when the table restores a game of another adventure while
  // the module is open. The place asked for was in the last adventure, so it doesn't count in the new one.
  const [visit, setVisit] = useState<{
    request: number;
    adventureKey: string | null;
    asked: AdventureBookPlace | null;
    stored: StoredPlace | null;
  } | null>(null);
  const asksAgain = visit?.request !== request;
  if (open && (asksAgain || (adventureKey !== null && visit.adventureKey !== adventureKey))) {
    setVisit({
      request,
      adventureKey,
      asked: asksAgain || visit.adventureKey === null ? requested : null,
      stored: adventureKey === null || userId === null ? null : readPlace(userId, tableId, adventureKey),
    });
  } else if (!open && visit !== null) {
    setVisit(null);
  }
  const place = visit?.asked ?? null;
  const stored = visit?.stored ?? null;
  const storedPage = stored !== null && book !== null && findPage(book, stored.page) !== null ? stored : null;
  const start: AdventureBookPlace =
    place ?? (storedPage !== null ? { page: storedPage.page } : { page: adventureBookPage.overview });
  const startScroll = place === null && storedPage !== null ? storedPage.scroll : 0;

  // "Show in adventure key" closes the module, turns the dock to the referee panel's Key, and lets the Key take focus.
  const closeForHandoff = useAdventureBook((s) => s.closeForHandoff);
  const endHandoff = useAdventureBook((s) => s.endHandoff);
  const showInKey = useAdventureKeyRequest((s) => s.show);
  const setPreference = usePreferences((s) => s.set);
  const showRoomInKey = useCallback(
    (target: AdventureKeyTarget) => {
      setPreference('dockTab', 'referee');
      setPreference('dockCollapsed', false);
      showInKey(target);
      closeForHandoff();
    },
    [setPreference, showInKey, closeForHandoff],
  );
  const pane = usePlayPane();
  const handingOff = useAdventureBook((s) => s.handingOff);
  const shown = open && offered;
  const attached = useBookHostAttached();

  // Where focus goes when the module closes: the element that had it when the module opened, such as the strip's
  // button, or whatever the referee was on when Shift+M opened it. A handoff to the Key tab places focus itself.
  const opener = useRef<HTMLElement | null>(null);
  const wasShown = useRef(false);
  const lastForm = useRef(pane.form);
  useLayoutEffect(() => {
    if (shown && !wasShown.current) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    if (!shown && wasShown.current && lastForm.current === 'pane') {
      if (handingOff) endHandoff();
      else if (opener.current?.isConnected === true) opener.current.focus();
    }
    if (shown) lastForm.current = pane.form;
    wasShown.current = shown;
  }, [shown, pane.form, handingOff, endHandoff]);

  // The drawer also closes when the window grows and the module becomes a pane. The module is still open then, and
  // focus is already in its new place.
  const stillShown = useRef(shown);
  useLayoutEffect(() => {
    stillShown.current = shown;
  }, [shown]);
  const restoreOpener = useCallback(
    (event: Event) => {
      event.preventDefault();
      if (stillShown.current) return;
      if (useAdventureBook.getState().handingOff) {
        endHandoff();
        return;
      }
      if (opener.current?.isConnected === true) opener.current.focus();
    },
    [endHandoff],
  );

  // Crossing the wide breakpoint with the pane open turns it into the drawer, and focus stays where it is. With focus
  // outside the module the module closes instead, and opens where the referee left it.
  const fits = useRef(pane.fits);
  useLayoutEffect(() => {
    const crossed = fits.current !== pane.fits;
    fits.current = pane.fits;
    if (crossed && shown && !pane.fits && !focusInBook()) close();
  }, [pane.fits, shown, close]);

  // Turning off the lens with focus in the module sends focus to the dock.
  useLayoutEffect(
    () => () => {
      if (bookHost().contains(document.activeElement)) queueMicrotask(focusDock);
    },
    [],
  );

  const uncover = useCallback(() => {
    // The button leaves the header, so focus moves to the pane's splitter.
    const splitter = bookHost().closest('aside')?.nextElementSibling;
    if (splitter instanceof HTMLElement) splitter.focus();
    setPreference('bookCovered', false);
  }, [setPreference]);
  const chrome = useMemo<BookChrome>(
    () =>
      pane.form === 'pane'
        ? {
            form: 'pane',
            onClose: close,
            uncover: pane.covered ? { label: 'Show map', icon: 'map', onPress: uncover } : undefined,
          }
        : { form: 'drawer' },
    [pane.form, pane.covered, close, uncover],
  );
  const inputRef = useRef<HTMLInputElement>(null);

  const remember = useCallback(
    (at: AdventureBookPlace, scroll: number) => {
      if (adventureKey !== null && userId !== null)
        writePlace(userId, tableId, { adventure: adventureKey, page: at.page, scroll });
    },
    [userId, tableId, adventureKey],
  );

  return (
    <>
      {offered && <BookCommands />}
      {book !== null && <PageActions book={book} />}
      <BookDrawer open={shown && pane.form === 'drawer'} onClose={close} onCloseAutoFocus={restoreOpener}>
        <BookSlot />
      </BookDrawer>
      {shown &&
        attached &&
        createPortal(
          <BookReader
            book={book}
            name={book?.name ?? gameName}
            error={loadError}
            onRetry={retry}
            data={data}
            start={start}
            startScroll={startScroll}
            focus={focus}
            request={{ place, count: request }}
            inputRef={inputRef}
            chrome={chrome}
            onPlace={remember}
            onShowInKey={showRoomInKey}
          />,
          bookHost(),
        )}
    </>
  );
}
