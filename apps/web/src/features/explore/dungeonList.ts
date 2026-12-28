/** The dungeons of the adventure being played that everyone at the table may know of, for the town and the map. */
import type { GameState } from '@bxvtt/shared/protocol';
import { getApi } from '@/app';

/** A dungeon the party can set out for. */
export interface ListedDungeon {
  id: string;
  name: string;
}

const lists = new Map<string, Promise<ListedDungeon[]>>();

/** Forgets the lists that were read, so a test starts clean. */
export function resetDungeonCache(): void {
  lists.clear();
}

/** The key of a game's list. A restored save is another session, and it can be of another adventure. */
export function dungeonListKey(tableId: string, sessionId: string | null): string {
  return `${tableId}:${sessionId ?? ''}`;
}

/**
 * Reads the dungeons of the adventure being played from the table's adventure list, once per session.
 *
 * The server gives the adventure being played the game's `adventure_id`, which is empty for a restored game whose save
 * doesn't say which adventure it started on. Never look for it by title, because two adventures can share one.
 *
 * @param tableId - The table's ID.
 * @param sessionId - The game's `session_id`.
 * @param adventureId - The game's `adventure_id`.
 */
export function loadDungeonList(
  tableId: string,
  sessionId: string | null,
  adventureId: GameState['adventure_id'],
): Promise<ListedDungeon[]> {
  const key = dungeonListKey(tableId, sessionId);
  const known = lists.get(key);
  if (known !== undefined) return known;
  const request = getApi()
    .listAdventures(tableId)
    .then((list) => {
      const listing = list.items.find((item) => item.id === (adventureId ?? ''));
      return (listing?.info.dungeons ?? []).map(({ id, name }) => ({ id, name }));
    });
  lists.set(key, request);
  // An empty list can be one that the server couldn't fill, so the next reader asks again.
  const forget = () => {
    if (lists.get(key) === request) lists.delete(key);
  };
  request.then((dungeons) => dungeons.length === 0 && forget(), forget);
  return request;
}
