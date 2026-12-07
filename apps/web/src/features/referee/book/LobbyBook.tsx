/**
 * The adventure module in the lobby, where the referee reads an adventure before choosing it. The lobby shows the
 * adventure picker only to a referee, and the server sends the document only to the table's referee. The module
 * opens at the adventure's overview every time.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Adventure } from '@bxvtt/shared/bxapi';
import {
  adventureBookPage,
  describeProblem,
  getApi,
  holdAdventureBook,
  useAdventureBook,
  useTextContext,
  type ProblemMessage,
} from '@/app';
import { levelNamesOf } from '../model/levelNames';
import type { RefereeData } from '../useReferee';
import { BookDrawer } from './BookDrawer';
import { buildBook } from './model';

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
          if (!cancelled) setLoaded({ key, adventure: null, error: describeProblem(error) });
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

  return (
    <BookDrawer
      open={open}
      onClose={close}
      book={book}
      name={book?.name ?? (adventureId === null ? '' : (names.get(adventureId) ?? ''))}
      error={current?.error ?? null}
      onRetry={() => setAttempt((n) => n + 1)}
      data={data}
      start={START}
      focus="find"
    />
  );
}
