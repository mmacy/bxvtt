/**
 * Where the referee left the adventure module during play, kept per user and table in this browser: the page and how far down
 * it was read. The module reopens there, after a reload too. The place belongs to one adventure, so a game of another
 * adventure, or a new upload of the same one, opens at the overview.
 */
import type { GameState } from '@bxvtt/shared/protocol';
import { scopedStorage } from '@/app';

const storage = scopedStorage('adventureModule');

/** A stored place: the adventure it belongs to, the page, and the page's scroll position in pixels. */
export interface StoredPlace {
  adventure: string;
  page: string;
  scroll: number;
}

function isStoredPlace(value: unknown): value is StoredPlace {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.adventure === 'string' &&
    typeof record.page === 'string' &&
    typeof record.scroll === 'number' &&
    Number.isFinite(record.scroll)
  );
}

/**
 * What names a game's adventure for {@link readPlace}. A restored game can have no adventure ID, and then it's the game's
 * session. The title isn't enough, because two adventures can share one.
 *
 * @param game - The game, or `null` before it loads.
 */
export function placeKey(game: Pick<GameState, 'adventure_id' | 'session_id'> | null): string | null {
  return game === null ? null : (game.adventure_id ?? game.session_id);
}

/**
 * The place the referee left the module at this table, or `null` when there is none for this adventure.
 *
 * @param userId - The signed-in user, so two people who share a browser keep their own places.
 * @param tableId - The table.
 * @param adventure - What names the game's adventure, from {@link placeKey}.
 */
export function readPlace(userId: string, tableId: string, adventure: string): StoredPlace | null {
  const stored = storage.read(`place.${userId}.${tableId}`);
  return isStoredPlace(stored) && stored.adventure === adventure ? stored : null;
}

/** Remembers where the referee is reading at this table. */
export function writePlace(userId: string, tableId: string, place: StoredPlace): void {
  storage.write(`place.${userId}.${tableId}`, { ...place, scroll: Math.max(0, Math.round(place.scroll)) });
}
