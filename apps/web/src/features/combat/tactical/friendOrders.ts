/**
 * Who gives the orders of the members whom nobody here plays, in a battle on a grid with no referee: those of a friend who
 * is away, a member without a player, and a member whom the round has waited long for. One person at a time has them.
 *
 * The server decides who that is and tells every browser, this one too, so a press changes nothing on screen until the
 * server's answer. It doesn't refuse an order from anyone else who may stand in.
 */
import type { GameState, OrdersRequest, PersonActivity } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  canStandIn,
  useActivities,
  useAlone,
  useNoReferee,
  usePermissionContext,
  usePresence,
  useTableStoreApi,
  type PermissionContext,
} from '@/app';

/** How often the browser says again whose orders it gives. The server drops a notice that nobody renews in 10 seconds. */
const RENEW_MS = 5000;

export interface FriendOrders {
  /** Whether the user may give the member's orders in place of whoever plays them, whoever has them now. */
  mayTake: (memberId: string) => boolean;
  /** The user ID of the person who has the member's orders, or `null` while nobody has. */
  holderOf: (memberId: string) => string | null;
  /** Whether the user has the member's orders: they took them, or nobody else here could. */
  has: (memberId: string) => boolean;
}

/**
 * Reads who has whose orders.
 *
 * @param permissions - The game and the reader.
 * @param activities - What the server says that people are in the middle of.
 * @param online - The people with a connection.
 */
export function friendOrders(
  permissions: PermissionContext,
  activities: readonly PersonActivity[],
  online: ReadonlySet<string>,
): FriendOrders {
  const { userId, members = [], away = [] } = permissions;
  const mayStandIn = (person: string, memberId: string) =>
    canStandIn({ ...permissions, userId: person }, memberId);
  // The friend's return reaches the browser before the notice about their orders ends.
  const holderOf = (memberId: string) =>
    activities.find(
      ({ user_id, activity }) =>
        activity.kind === 'orders' &&
        activity.character_ids.includes(memberId) &&
        mayStandIn(user_id, memberId),
    )?.user_id ?? null;
  const others = members
    .map((member) => member.user_id)
    .filter((id) => id !== userId && online.has(id) && !away.some((person) => person.user_id === id));
  const mayTake = (memberId: string) => canStandIn(permissions, memberId);
  return {
    mayTake,
    holderOf,
    has: (memberId) => {
      if (!mayTake(memberId)) return false;
      const holder = holderOf(memberId);
      return holder === null ? !others.some((id) => mayStandIn(id, memberId)) : holder === userId;
    },
  };
}

/** Who has whose orders now. */
export function useFriendOrders(): FriendOrders {
  const permissions = usePermissionContext();
  const activities = useActivities();
  const online = usePresence();
  return useMemo(() => friendOrders(permissions, activities, online), [permissions, activities, online]);
}

/** A request for some members' orders in the battle of the game that the browser shows. */
function requestFor(
  { game_number = 0, revision }: Pick<GameState, 'game_number' | 'revision'>,
  character_ids: string[],
): OrdersRequest {
  return { kind: 'orders', character_ids, game_number, revision };
}

/** Asks for a member's orders, from the person who has them when someone does. */
export function useTakeOrders(): (memberId: string, from: string | null) => void {
  const store = useTableStoreApi();
  const { game } = usePermissionContext();
  return useCallback(
    (memberId, from) => {
      if (game !== null) store.getState().sendActivity(requestFor(game, [memberId]), from ?? undefined);
    },
    [store, game],
  );
}

/**
 * Keeps the orders that the user has for as long as this browser shows the battle, and takes those of a member who acts when
 * nobody else here could.
 */
export function useKeepOrders(): void {
  const store = useTableStoreApi();
  const noReferee = useNoReferee();
  // A person alone has nobody to tell.
  const alone = useAlone();
  const orders = useFriendOrders();
  const { game } = usePermissionContext();
  const key = useMemo(() => {
    const acting = game?.view.encounter?.tactical?.acting;
    if (!noReferee || alone || game === null || acting === undefined) return '';
    const kept = game.view.party
      .map((member) => member.id)
      .filter((id) => orders.has(id) && (orders.holderOf(id) !== null || acting.includes(id)));
    return kept.join(' ');
  }, [noReferee, alone, orders, game]);
  // The game that `key` was read from, so a renewal never names a battle that the orders weren't for.
  const shown = useRef(game);
  useEffect(() => {
    shown.current = game;
  }, [game]);
  useEffect(() => {
    if (key === '') return;
    const renew = () => {
      if (shown.current !== null) store.getState().sendActivity(requestFor(shown.current, key.split(' ')));
    };
    renew();
    const timer = setInterval(renew, RENEW_MS);
    return () => clearInterval(timer);
  }, [store, key]);
}
