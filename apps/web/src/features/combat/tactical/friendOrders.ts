/**
 * Who gives the orders of the members whom nobody here plays, in a battle on a grid with no referee: those of a friend who
 * is away, a member without a player, and a member whom the round has waited long for. One person at a time has them.
 *
 * The server decides who that is and tells every browser, this one too, so a press changes nothing on screen until the
 * server's answer. It doesn't refuse an order from anyone else who may stand in, or from the member's own player.
 *
 * The player can be here too and see the battle, idle or stepped away. While someone else has their member's orders, their
 * screen has no choices for the member. Their next input ends the other person's orders, and the choices come back. That
 * input was for a screen without them, so for a moment they take no click and no key ({@link useOrdersReturn}).
 */
import { orderedBy, type GameState, type OrdersRequest, type PersonActivity } from '@bxvtt/shared/protocol';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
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

/**
 * How long the choices of a member who came back to their player show before they take a click or a key, in milliseconds.
 * The move of the pointer that brings them back can end in a click, and a slow reach for the mouse takes most of a second.
 */
export const RETURN_MS = 1000;

export interface FriendOrders {
  /** Whether the user may give the member's orders in place of whoever plays them, whoever has them now. */
  mayTake: (memberId: string) => boolean;
  /** The user ID of the person who has the member's orders, or `null` while nobody has. */
  holderOf: (memberId: string) => string | null;
  /** Whether the user has the member's orders: they took them, or nobody else here could. */
  has: (memberId: string) => boolean;
  /** Whether the member is the user's own and someone else has their orders. */
  isLent: (memberId: string) => boolean;
  /**
   * Whether the user has to ask for the orders of their own member back, because their input alone doesn't end the other
   * person's: the round has waited long for the member, or the user stepped away.
   */
  mayTakeBack: (memberId: string) => boolean;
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
  const { userId, members = [], away = [], game } = permissions;
  const isAway = (id: string) => away.some((person) => person.user_id === id);
  const playerOf = (memberId: string) => (game === null ? null : orderedBy(game.view, game.seats, memberId));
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
    .filter((id) => id !== userId && online.has(id) && !isAway(id));
  const mayTake = (memberId: string) => canStandIn(permissions, memberId);
  const isLent = (memberId: string) => {
    if (userId === null || playerOf(memberId) !== userId) return false;
    const holder = holderOf(memberId);
    return holder !== null && holder !== userId;
  };
  return {
    mayTake,
    holderOf,
    has: (memberId) => {
      if (!mayTake(memberId)) return false;
      const holder = holderOf(memberId);
      if (holder !== null) return holder === userId;
      const player = playerOf(memberId);
      return !others.some((id) => id === player || mayStandIn(id, memberId));
    },
    isLent,
    mayTakeBack: (memberId) =>
      isLent(memberId) && !away.some((person) => person.user_id === userId && !person.stepped_away),
  };
}

/** Who has whose orders now. */
export function useFriendOrders(): FriendOrders {
  const permissions = usePermissionContext();
  const activities = useActivities();
  const online = usePresence();
  return useMemo(() => friendOrders(permissions, activities, online), [permissions, activities, online]);
}

interface OrdersReturn {
  /** The user's own members whose orders someone else has, or had until a moment ago, as a list with spaces. */
  lent: string;
  /** Whether the orders of one of them have just come back. */
  returning: boolean;
  /** How many times orders of the user's own members have gone to someone else or come back. */
  times: number;
}

/** What {@link useOrdersReturn} notes about the user's own members. */
export const useReturnState = create<OrdersReturn>()(() => ({ lent: '', returning: false, times: 0 }));

/** The user's own members whose orders someone else has in the round that is open, as a list with spaces. */
function useLent(): string {
  const { game } = usePermissionContext();
  const { isLent } = useFriendOrders();
  if (game?.view.encounter?.tactical?.round_open !== true) return '';
  return game.view.party
    .map((member) => member.id)
    .filter(isLent)
    .join(' ');
}

/** Whether a member is in one list and not in a later one. */
function someoneBack(before: string, now: string): boolean {
  const lent = now.split(' ');
  return before !== '' && before.split(' ').some((id) => !lent.includes(id));
}

/**
 * Whether the orders of a member of the user's own have just come back. The screen then shows the choices again, and takes
 * no click and no key for them.
 */
export function useJustReturned(): boolean {
  const lent = useLent();
  return useReturnState((state) => someoneBack(state.lent, lent));
}

/** Notes when the orders of the user's own members go and come back. Mount it once, with the stage. */
export function useOrdersReturn(): void {
  const lent = useLent();
  useLayoutEffect(() => {
    const note = () =>
      useReturnState.setState((state) =>
        state.lent === lent ? { returning: false } : { lent, returning: false, times: state.times + 1 },
      );
    if (!someoneBack(useReturnState.getState().lent, lent)) {
      note();
      return;
    }
    useReturnState.setState({ returning: true });
    const timer = setTimeout(note, RETURN_MS);
    return () => clearTimeout(timer);
  }, [lent]);
  useLayoutEffect(() => () => useReturnState.setState({ lent: '', returning: false }), []);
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
