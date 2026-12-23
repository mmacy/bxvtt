import type { PlayableAdventure } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useState } from 'react';
import { describeProblem, getApi, underTitle, useIdentity } from '@/app';

export interface AdventuresState {
  /** The server's adventures and the person's own, or `null` until they load. */
  adventures: PlayableAdventure[] | null;
  /** Why they didn't load, or `null`. */
  error: string | null;
  reload: () => void;
}

/** Loads the adventures that the person can play. A visitor gets the ones that come with the server. */
export function useAdventures(): AdventuresState {
  const unknown = useIdentity((s) => s.status === 'unknown');
  const token = useIdentity((s) => s.token);
  const [adventures, setAdventures] = useState<PlayableAdventure[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (unknown) return;
    let cancelled = false;
    getApi()
      .listPlayableAdventures()
      .then(
        ({ items }) => {
          if (cancelled) return;
          setAdventures(items);
          setError(null);
        },
        (problem: unknown) => !cancelled && setError(underTitle(describeProblem(problem))),
      );
    return () => {
      cancelled = true;
    };
  }, [unknown, token, attempt]);

  return { adventures, error, reload };
}
