import type { MovedPlace, TableList, TableSummary } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { describeProblem, getApi, underTitle, useIdentity } from '@/app';
import { sortTables, type SortedTables } from './games';

/** A person's tables, as the first page and an adventure's page show them. */
export interface TablesState {
  /** The tables, or `null` until they load. A visitor has none. */
  tables: SortedTables | null;
  /** The person's places in games that moved to another browser, until the person answers each one. */
  moved: readonly MovedPlace[];
  /** Why they didn't load, or `null`. */
  error: string | null;
  reload: () => void;
}

/** Loads the person's tables, and loads them again each time the window takes focus. */
export function useTables(): TablesState {
  const status = useIdentity((s) => s.status);
  const token = useIdentity((s) => s.token);
  const [answer, setAnswer] = useState<{
    token: string;
    list: TableList | null;
    error: string | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  // A visitor who becomes a user on this page, by starting something, still has no tables. The page keeps its place
  // meanwhile instead of showing that it loads.
  const [visited, setVisited] = useState(false);
  if (status === 'anonymous' && !visited) setVisited(true);

  useEffect(() => {
    if (token === null) return;
    let cancelled = false;
    getApi()
      .listTables()
      .then(
        async (list) => {
          if (cancelled) return;
          setAnswer({ token, list, error: null });
          // A friend can finish a game before the server has checked who can carry on.
          const pending = list.items.filter(
            (game) =>
              game.kind === 'no_referee' &&
              game.lasting !== undefined &&
              game.game?.result === 'lost' &&
              (!game.carry_on || game.carry_on === 'unknown'),
          );
          if (!pending.length) return;
          await Promise.allSettled(pending.map((game) => getApi().getTable(game.id)));
          if (cancelled) return;
          const updated = await getApi()
            .listTables()
            .catch(() => null);
          if (!cancelled && updated) setAnswer({ token, list: updated, error: null });
        },
        (problem: unknown) => {
          if (cancelled || useIdentity.getState().noteSignedOut(problem, token)) return;
          const error = underTitle(describeProblem(problem));
          setAnswer((last) => ({ token, list: last?.token === token ? last.list : null, error }));
        },
      );
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);

  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);

  const mine = answer !== null && answer.token === token ? answer : null;
  const items = mine?.list?.items ?? (visited || status === 'anonymous' ? NONE : null);
  const tables = useMemo(() => (items === null ? null : sortTables(items)), [items]);
  return { tables, moved: mine?.list?.moved ?? NO_MOVES, error: mine?.error ?? null, reload };
}

const NONE: TableSummary[] = [];
const NO_MOVES: MovedPlace[] = [];
