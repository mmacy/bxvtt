import { useCallback, useEffect, useMemo, useState } from 'react';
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
 *
 * @param options - `retryControl` is `true` for a caller that shows a "Try again" button beside the error, so the
 * error's text doesn't say "Try again" too.
 */
export function useAdventureDocument(options: { retryControl?: boolean } = {}): {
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
    failure: unknown;
    failed: boolean;
  }>({ key: null, attempt: 0, data: null, failure: null, failed: false });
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
        if (!cancelled) setState({ key, attempt, data, failure: null, failed: false });
      },
      (error: unknown) => {
        if (!cancelled) setState({ key, attempt, data: null, failure: error, failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, tableId, attempt]);

  const retryControl = options.retryControl === true;
  const error = useMemo(
    () => (state.failed ? describeProblem(state.failure, { retryControl }) : null),
    [state.failed, state.failure, retryControl],
  );
  if (key === null) return { data: null, loading: false, error: null, retry };
  if (state.key !== key || state.attempt !== attempt)
    return { data: null, loading: true, error: null, retry };
  return { data: state.data, loading: false, error, retry };
}
