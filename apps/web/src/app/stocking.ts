import type { Stocking, StockingRoom } from '@bxvtt/shared/protocol';
import { useEffect, useMemo, useState } from 'react';
import { getApi } from './api';
import { useTableStore } from './table/context';
import { useRefereeLens } from './table/hooks';

const stockings = new Map<string, Promise<Stocking | null>>();

/** The stocking of the current game, with a lookup of one room. */
export interface GameStocking {
  /** The stocking of the game's rolled dungeon. */
  stocking: Stocking;
  /**
   * The stocking of one room, or `null` for a room the stocking doesn't list, such as one in another dungeon.
   *
   * @param dungeonId - The dungeon ID.
   * @param levelNumber - The level number.
   * @param areaId - The area ID.
   */
  room: (dungeonId: string, levelNumber: number, areaId: string) => StockingRoom | null;
}

/**
 * The stocking of the current game's adventure, for a referee with the lens on: what the dice put in each room of a
 * rolled dungeon. It loads once per game from `GET /api/tables/{t}/game/stocking` and is shared by every caller. It
 * is `null` for a player, for a referee with the lens off, while it loads, when it couldn't load, and for an
 * adventure that wasn't rolled.
 *
 * ```tsx
 * const stocking = useGameStocking();
 * const room = stocking?.room(dungeonId, level.number, area.id);
 * ```
 */
export function useGameStocking(): GameStocking | null {
  const lens = useRefereeLens();
  const tableId = useTableStore((s) => s.tableId);
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const key = lens && sessionId !== null ? `${tableId}:${sessionId}` : null;
  const [state, setState] = useState<{ key: string | null; stocking: Stocking | null }>({
    key: null,
    stocking: null,
  });

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    let request = stockings.get(key);
    if (request === undefined) {
      request = getApi()
        .getGameStocking(tableId)
        .then((answer) => answer.stocking);
      stockings.set(key, request);
      request.catch(() => stockings.delete(key));
    }
    request.then(
      (stocking) => {
        if (!cancelled) setState({ key, stocking });
      },
      () => {
        if (!cancelled) setState({ key, stocking: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, tableId]);

  const stocking = key !== null && state.key === key ? state.stocking : null;
  return useMemo(() => {
    if (stocking === null) return null;
    const rooms = new Map<string, StockingRoom>();
    for (const level of stocking.levels) {
      for (const room of level.rooms) rooms.set(`${level.number}:${room.area_id}`, room);
    }
    return {
      stocking,
      room: (dungeonId, levelNumber, areaId) =>
        dungeonId === stocking.dungeon_id ? (rooms.get(`${levelNumber}:${areaId}`) ?? null) : null,
    };
  }, [stocking]);
}
