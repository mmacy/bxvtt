/**
 * The adventure module in the lobby, where the referee reads an adventure before choosing it. The lobby shows the
 * adventure picker only to a referee, and the server sends the document only to the table's referee. The module
 * opens at the adventure's overview every time. At `breakpoints.wide` and wider it is a pane beside the lobby's
 * content, with the width the referee left in the lobby, and below that a drawer.
 */
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Adventure } from '@bxvtt/shared/bxapi';
import {
  adventureBookPage,
  describeProblem,
  getApi,
  holdAdventureBook,
  useAdventureBook,
  usePreferences,
  useTextContext,
  type ProblemMessage,
} from '@/app';
import { levelNamesOf } from '../model/levelNames';
import { usePageBook } from '@/ui/layout/PageLayout';
import { lobbyBookRoom, useWindowSize } from '@/ui/layout/bookRoom';
import type { RefereeData } from '../useReferee';
import { BookDrawer } from './BookDrawer';
import { BookReader } from './BookReader';
import { bookHost, BookSlot, focusInBook, useBookHostAttached } from './host';
import { buildBook } from './model';
import type { BookChrome } from './Running';

const START = { page: adventureBookPage.overview };

export interface LobbyBookProps {
  tableId: string;
  /** The names of the table's adventures by listing ID, for the header while an adventure loads. */
  names: ReadonlyMap<string, string>;
}

export default function LobbyBook({ tableId, names }: LobbyBookProps) {
  const open = useAdventureBook((s) => s.open && s.screen === 'lobby');
  const adventureId = useAdventureBook((s) => s.adventureId);
  const close = useAdventureBook((s) => s.close);
  const ctx = useTextContext();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    adventure: Adventure | null;
    error: ProblemMessage | null;
  } | null>(null);
  const key = open && adventureId !== null ? `${adventureId}:${attempt}` : null;

  useEffect(() => {
    if (key === null || adventureId === null) return;
    let cancelled = false;
    getApi()
      .getAdventureBook(tableId, adventureId)
      .then(
        (adventure) => {
          if (!cancelled) setLoaded({ key, adventure, error: null });
        },
        (error: unknown) => {
          // "Try again" is a button beside the message, so the message doesn't say it too.
          if (!cancelled)
            setLoaded({ key, adventure: null, error: describeProblem(error, { retryControl: true }) });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [key, tableId, adventureId]);

  // Leaving the lobby closes its module.
  useEffect(() => holdAdventureBook('lobby'), []);

  const current = loaded !== null && loaded.key === key ? loaded : null;
  const adventure = current?.adventure ?? null;
  const book = useMemo(() => (adventure === null ? null : buildBook(adventure)), [adventure]);
  const data = useMemo<RefereeData>(
    () => ({
      state: null,
      adventure,
      adventureLoading: false,
      adventureError: null,
      ctx,
      names: levelNamesOf(adventure),
      record: null,
      place: null,
      here: null,
    }),
    [adventure, ctx],
  );

  const fits = useWindowSize((width) => lobbyBookRoom(width).fits);
  const width = usePreferences((s) => s.lobbyBookWidth);
  const covered = usePreferences((s) => s.lobbyBookCovered);
  const setPreference = usePreferences((s) => s.set);
  const attached = useBookHostAttached();
  const form = fits ? 'pane' : 'drawer';

  // The lobby's module lives only while it is open, so it takes focus from the opener when it mounts and gives it
  // back when it unmounts, such as the adventure card's button.
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    return () => {
      if (opener.current?.isConnected === true) opener.current.focus();
    };
  }, []);

  // Crossing the wide breakpoint with the pane open turns it into the drawer, and focus stays where it is. With focus
  // outside the module the module closes instead.
  const wasFitting = useRef(fits);
  useLayoutEffect(() => {
    const crossed = wasFitting.current !== fits;
    wasFitting.current = fits;
    if (crossed && !fits && !focusInBook()) close();
  }, [fits, close]);

  const uncover = useCallback(() => {
    // The button leaves the header, so focus moves to the pane's splitter.
    const splitter = bookHost().closest('aside')?.nextElementSibling;
    if (splitter instanceof HTMLElement) splitter.focus();
    setPreference('lobbyBookCovered', false);
  }, [setPreference]);
  const chrome = useMemo<BookChrome>(
    () =>
      form === 'pane'
        ? {
            form: 'pane',
            onClose: close,
            uncover: covered ? { label: 'Show lobby', icon: 'list', onPress: uncover } : undefined,
          }
        : { form: 'drawer' },
    [form, covered, close, uncover],
  );

  const slot = useMemo(() => <BookSlot />, []);
  usePageBook(
    open && form === 'pane'
      ? {
          content: slot,
          label: 'Adventure module',
          width,
          onWidthChange: (next) => setPreference('lobbyBookWidth', next),
          covered,
          onCoveredChange: (next) => setPreference('lobbyBookCovered', next),
          onClose: close,
        }
      : null,
  );
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <BookDrawer
        open={open && form === 'drawer'}
        onClose={close}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <BookSlot />
      </BookDrawer>
      {open &&
        attached &&
        createPortal(
          <BookReader
            book={book}
            name={book?.name ?? (adventureId === null ? '' : (names.get(adventureId) ?? ''))}
            error={current?.error ?? null}
            onRetry={() => setAttempt((n) => n + 1)}
            data={data}
            start={START}
            focus="find"
            inputRef={inputRef}
            chrome={chrome}
          />,
          bookHost(),
        )}
    </>
  );
}
