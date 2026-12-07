/**
 * The adventure module on the play screen. The play screen mounts it only for a referee with the lens on, so a
 * player's browser never loads it and never receives the document. It owns the module's shortcut and its command
 * palette entries, and it reopens the module where the referee left it at this table.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { ADVENTURE_MODULE_ICON } from './icon';
import { buildBook, findPage, qualifiedLevelLabel, type Book, type BookPage } from './model';
import { adventureHasBook, text } from './offered';
import { readPlace, writePlace, type StoredPlace } from './place';

const GROUP = 'Adventure module';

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
  const { retry } = useAdventureDocument();
  const tableId = useTableId();
  const userId = useCurrentUser()?.id ?? null;
  const adventureKey = useTableStore((s) => s.game?.adventure_id ?? s.game?.adventure_name ?? null);
  const gameName = useTableStore((s) => s.game?.adventure_name ?? '');
  const open = useAdventureBook((s) => s.open && s.screen === 'play');
  const place = useAdventureBook((s) => s.place);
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
  // The stored place is read once per visit, when the module opens.
  const [visit, setVisit] = useState<{ request: number; stored: StoredPlace | null } | null>(null);
  if (open && visit?.request !== request) {
    setVisit({
      request,
      stored: adventureKey === null || userId === null ? null : readPlace(userId, tableId, adventureKey),
    });
  } else if (!open && visit !== null) {
    setVisit(null);
  }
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
  const onCloseAutoFocus = useCallback(
    (event: Event) => {
      if (!useAdventureBook.getState().handingOff) return;
      event.preventDefault();
      endHandoff();
    },
    [endHandoff],
  );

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
      <BookDrawer
        open={open && offered}
        onClose={close}
        book={book}
        name={book?.name ?? gameName}
        error={data.adventureError}
        onRetry={retry}
        data={data}
        start={start}
        startScroll={startScroll}
        focus={focus}
        request={{ place, count: request }}
        onPlace={remember}
        onShowInKey={showRoomInKey}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    </>
  );
}
