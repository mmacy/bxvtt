import type { TableSummary } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { describeProblem, getApi, underTitle, useIdentity } from '@/app';
import { sortTables, type SortedTables } from './games';

/** A person's tables, as the first page and an adventure's page show them. */
export interface TablesState {
  /** The tables, or `null` until they load. A visitor has none. */
  tables: SortedTables | null;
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
    items: TableSummary[] | null;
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
        (list) => !cancelled && setAnswer({ token, items: list.items, error: null }),
        (problem: unknown) => {
          if (cancelled) return;
          const error = underTitle(describeProblem(problem));
          setAnswer((last) => ({ token, items: last?.token === token ? last.items : null, error }));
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
  const items = mine?.items ?? (visited || status === 'anonymous' ? NONE : null);
  const tables = useMemo(() => (items === null ? null : sortTables(items)), [items]);
  return { tables, error: mine?.error ?? null, reload };
}

const NONE: TableSummary[] = [];
