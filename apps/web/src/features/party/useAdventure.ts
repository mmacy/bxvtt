import type { PlayableAdventure } from '@bxvtt/shared/protocol';
import { useEffect, useState } from 'react';
import { getApi } from '@/app';

/**
 * The game's adventure as a player may read it, or `null` until it loads. It stays `null` for a friend when the starter
 * added the adventure from a file or rolled it, because each person reads only their own. The page then has the
 * adventure's name from the game, with no link and nothing about the party that the adventure is written for.
 *
 * @param id - The adventure's ID, from the table.
 */
export function useAdventure(id: string | null): PlayableAdventure | null {
  const [loaded, setLoaded] = useState<PlayableAdventure | null>(null);
  useEffect(() => {
    if (id === null) return;
    let cancelled = false;
    getApi()
      .getPlayableAdventure(id)
      .then(
        (adventure) => !cancelled && setLoaded(adventure),
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [id]);
  return loaded?.id === id ? loaded : null;
}
