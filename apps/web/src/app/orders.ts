/**
 * The one way to an order: a request that acts on the game the table plays, such as a command, a declaration, or a seat.
 *
 * An order carries the game that its person chose it in. A restored save puts another game in that one's place, with the
 * same member IDs, so an order that waited, or was retried, or came from an open question would otherwise act on people and
 * places that its person never saw. {@link giveOrder} compares the two before every attempt and drops the order when they
 * differ. The server compares them again under its lock, because a restore can overtake a request on its way. No caller
 * checks for itself: {@link useGiveOrder} takes the game from the screen the person acted on, and `getApi()` has no order
 * methods.
 */
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { TableDetail } from '@bxvtt/shared/protocol';
import { useCallback, useMemo, useState } from 'react';
import { getOrderApi, type OrderApi } from './api';
import { useTableStore, useTableStoreApi } from './table/context';
import type { TableData, TableStore } from './table/store';

/** The game that an order was chosen in, or the table's stay in its lobby, which has no session and a number of its own. */
export interface ChosenGame {
  session_id: string | null;
  /** Missing when this client hasn't heard the number. */
  game_number?: number;
}

/** What a table plays now. */
function playing({ game, gameNumber }: Pick<TableData, 'game' | 'gameNumber'>): ChosenGame {
  const number = game === null ? (gameNumber ?? undefined) : game.game_number;
  return { session_id: game?.session_id ?? null, game_number: number };
}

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

/** Whether the table still plays the game that an order was chosen in, or is still in that lobby. */
export function stillPlays(store: TableStore, chosenIn: ChosenGame): boolean {
  const now = playing(store.getState());
  return now.session_id === chosenIn.session_id && now.game_number === chosenIn.game_number;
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
  return api.orderIn(chosenIn.game_number, () => request(api));
}

/**
 * The game on the screen. A handler that a component made keeps the game it was made for, so everything that goes on from
 * one act, such as each command of a batch, is for the game that the person acted in.
 */
export function useChosenGame(): ChosenGame {
  const sessionId = useTableStore((s) => playing(s).session_id);
  const gameNumber = useTableStore((s) => playing(s).game_number);
  return useMemo(() => ({ session_id: sessionId, game_number: gameNumber }), [sessionId, gameNumber]);
}

/**
 * Forgets what a component holds of a choice about the game when another game takes that one's place, or the table returns
 * to its lobby. The kit closes the window, and this drops what the window's owner kept: a ticked box, a chosen character.
 *
 * @param forget - Sets the component's own state. It runs while the component renders, before anything shows.
 */
export function useForgetWithGame(forget: () => void): void {
  const session = useTableStore((s) => s.game?.session_id ?? null);
  const [heldFor, setHeldFor] = useState(session);
  if (heldFor === session) return;
  setHeldFor(session);
  forget();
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

/**
 * Changes a table's name or settings. Turning on **Resolve rounds automatically** can resolve the round that is on, so that
 * change is an order for the game on the screen, from the switch and from a settings file alike. Any other change is about
 * the table, whatever it plays by the time the change arrives.
 */
export function useUpdateTable(): (
  tableId: string,
  body: Parameters<OrderApi['updateTable']>[1],
) => Promise<TableDetail> {
  const order = useGiveOrder();
  return useCallback(
    (tableId, body) =>
      body.settings?.auto_resolve === true || body.settings?.ruleset !== undefined
        ? order((api) => api.updateTable(tableId, body))
        : getOrderApi().updateTable(tableId, body),
    [order],
  );
}
