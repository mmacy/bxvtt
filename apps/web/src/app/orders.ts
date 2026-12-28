/**
 * The one way to an order: a request that acts on the game the table plays, such as a command, a declaration, or a seat.
 *
 * An order carries the game that its person chose it in. A restored save puts another game in that one's place, with the
 * same member IDs, so an order that waited, or was retried, or came from an open question would otherwise act on people and
 * places that its person never saw. {@link giveOrder} compares the two before every attempt and drops the order when they
 * differ. No caller checks for itself: {@link useGiveOrder} takes the game from the screen the person acted on, and
 * `getApi()` has no order methods.
 */
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GameState } from '@bxvtt/shared/protocol';
import { useCallback, useMemo } from 'react';
import { getOrderApi, type OrderApi } from './api';
import { useTableStore, useTableStoreApi } from './table/context';
import type { TableStore } from './table/store';

/** The game that an order was chosen in, or `null` when the table played none. */
export type ChosenGame = Pick<GameState, 'session_id' | 'game_number'> | null;

/** An order that wasn't sent, because the table plays another game by now. It reads as the server's own refusal does. */
export class OrderDropped extends BxvttProblemError {
  constructor() {
    super({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      code: 'revision_conflict',
      detail: 'The table plays another game.',
    });
  }
}

/** Whether the table still plays the game that an order was chosen in. */
export function stillPlays(store: TableStore, chosenIn: ChosenGame): boolean {
  const { game } = store.getState();
  if (game === null || chosenIn === null) return game === chosenIn;
  return game.session_id === chosenIn.session_id && game.game_number === chosenIn.game_number;
}

/**
 * Makes one attempt at an order. Each retry of an order is another call with the same `chosenIn`.
 *
 * @param store - The open table.
 * @param chosenIn - The game that the person saw as they acted.
 * @param request - Sends the order. It calls the API before it awaits anything, so that the request names `chosenIn`.
 * @throws OrderDropped when the table plays another game.
 */
export async function giveOrder<T>(
  store: TableStore,
  chosenIn: ChosenGame,
  request: (api: OrderApi) => Promise<T>,
): Promise<T> {
  if (!stillPlays(store, chosenIn)) throw new OrderDropped();
  const api = getOrderApi();
  return api.orderIn(chosenIn?.game_number, () => request(api));
}

/**
 * The game on the screen. A handler that a component made keeps the game it was made for, so everything that goes on from
 * one act, such as each command of a batch, is for the game that the person acted in.
 */
export function useChosenGame(): ChosenGame {
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const gameNumber = useTableStore((s) => s.game?.game_number);
  return useMemo(
    () => (sessionId === null ? null : { session_id: sessionId, game_number: gameNumber }),
    [sessionId, gameNumber],
  );
}

/**
 * Gives an order that isn't a command, for the game on the screen. Commands and declarations have hooks of their own.
 *
 * ```tsx
 * const order = useGiveOrder();
 * await run(() => order((api) => api.setSeat(tableId, memberId, userId)));
 * ```
 */
export function useGiveOrder(): <T>(request: (api: OrderApi) => Promise<T>) => Promise<T> {
  const store = useTableStoreApi();
  const chosenIn = useChosenGame();
  return useCallback((request) => giveOrder(store, chosenIn, request), [store, chosenIn]);
}
