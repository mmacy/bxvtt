import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import { describeProblem, getApi, type ProblemMessage } from '../api';
import { useTableStore } from './context';
import { useRefereeLens } from './hooks';

const documents = new Map<string, Promise<Record<string, unknown>>>();

/**
 * How many times each table's game has asked for its document again after a failure. Every caller reads the same
 * count, so "Try again" in one place loads the document for all of them.
 */
const useAttempts = create<{ attempts: Record<string, number>; bump: (key: string) => void }>()((set) => ({
  attempts: {},
  bump: (key) => set((state) => ({ attempts: { ...state.attempts, [key]: (state.attempts[key] ?? 0) + 1 } })),
}));

/**
 * The full adventure document of the current game, with its map and key, for a referee with the lens on. It
 * loads once per session from `GET /api/tables/{t}/game/adventure` and is shared by every caller. For a player,
 * and for a referee with the lens off, it is `null` and nothing loads. After a failure, `retry` asks again.
 */
export function useAdventureDocument(): {
  data: Record<string, unknown> | null;
  loading: boolean;
  error: ProblemMessage | null;
  retry: () => void;
} {
  const lens = useRefereeLens();
  const tableId = useTableStore((s) => s.tableId);
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const key = lens && sessionId !== null ? `${tableId}:${sessionId}` : null;
  const [state, setState] = useState<{
    key: string | null;
    attempt: number;
    data: Record<string, unknown> | null;
    error: ProblemMessage | null;
  }>({ key: null, attempt: 0, data: null, error: null });
  // A failed request leaves the shared map, so a new attempt asks the server again.
  const attempt = useAttempts((s) => (key === null ? 0 : (s.attempts[key] ?? 0)));
  const bump = useAttempts((s) => s.bump);
  const retry = useCallback(() => {
    if (key !== null) bump(key);
  }, [key, bump]);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    let request = documents.get(key);
    if (request === undefined) {
      request = getApi().getAdventureDocument(tableId);
      documents.set(key, request);
      request.catch(() => documents.delete(key));
    }
    request.then(
      (data) => {
        if (!cancelled) setState({ key, attempt, data, error: null });
      },
      (error: unknown) => {
        if (!cancelled) setState({ key, attempt, data: null, error: describeProblem(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, tableId, attempt]);

  if (key === null) return { data: null, loading: false, error: null, retry };
  if (state.key !== key || state.attempt !== attempt)
    return { data: null, loading: true, error: null, retry };
  return { data: state.data, loading: false, error: state.error, retry };
}
