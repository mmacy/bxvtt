/**
 * What a battle on the grid does by itself between rounds in a game with no referee: each member's guard against a gaze
 * stays on, and a round that nobody has anything to declare for starts.
 */
import type { TacticalDeclaration } from '@bxvtt/shared/bxapi';
import type { TacticalDeclarationBody, TacticalState } from '@bxvtt/shared/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  canActForParty,
  canStandIn,
  useAlone,
  useAway,
  useCanActForParty,
  useControllableMembers,
  useNoReferee,
  usePermissionContext,
  useTableStore,
  useTableUser,
  type PermissionContext,
} from '@/app';
import { useCombatUi } from '../state';
import { useFriendOrders } from './friendOrders';
import { useUndirectedTurn } from './frameHooks';
import { useDeclareCommands, useTacticalSlice, useTacticalView } from './hooks';
import { hasSomethingToDeclare } from './model';
import { useTacticalUi, type GazeGuard } from './state';

/** How long a round that starts by itself waits for friends' guards to be stored, in milliseconds. */
export const FRIENDS_GUARD_MS = 1000;

/**
 * How much longer each next person's browser waits to start such a round, in milliseconds. One browser starts it, and
 * another follows when the first is gone before the server has noticed.
 */
export const NEXT_STARTER_MS = 3000;

/**
 * Whose turn it is to start a round that starts by itself: how many people come before the reader, of those who are
 * online, aren't away, and may act for the party. Every browser counts them in the same order.
 *
 * @param permissions - The game and the reader.
 * @param online - The people with a connection.
 */
export function placeToStart(permissions: PermissionContext, online: readonly string[]): number {
  const { userId, members = [], away = [] } = permissions;
  const able = members
    .map((member) => member.user_id)
    .filter(
      (id) =>
        online.includes(id) &&
        !away.some((person) => person.user_id === id) &&
        canActForParty({ ...permissions, userId: id }).allowed,
    );
  const place = able.indexOf(userId ?? '');
  return place < 0 ? able.length : place;
}

/** The body that stores a declaration as it stands, without the member's ID. */
export function bodyOf(declaration: TacticalDeclaration | undefined): TacticalDeclarationBody {
  if (!declaration) return {};
  return Object.fromEntries(
    Object.entries(declaration).filter(
      ([key, value]) => key !== 'character_id' && value != null && value !== false,
    ),
  );
}

/** The guard a member keeps up: the person's choice in the turn panel, and otherwise the last round's. */
export function keptGuard(
  memberId: string,
  state: TacticalState,
  guards: Readonly<Record<string, GazeGuard | null>>,
): GazeGuard | null {
  const chosen = guards[memberId];
  return chosen === undefined ? (state.previous[memberId]?.gaze_defense ?? null) : chosen;
}

/**
 * The first of the person's own members whose stored declaration lacks the guard they keep up, or has one that they
 * turned off, with the declaration to store. `null` when there is none, or while a round is open.
 */
export function guardToStore(
  state: TacticalState,
  own: readonly string[],
  guards: Readonly<Record<string, GazeGuard | null>>,
): { memberId: string; body: TacticalDeclarationBody } | null {
  if (!state.active || state.round_open) return null;
  for (const option of state.options?.members ?? []) {
    const memberId = option.character_id;
    if (!own.includes(memberId)) continue;
    const guard = keptGuard(memberId, state, guards);
    if (guard !== null && !option.gaze_defenses.includes(guard)) continue;
    const { gaze_defense: stored = null, ...rest } = bodyOf(state.declarations[memberId]);
    if (stored !== guard) return { memberId, body: guard === null ? rest : { ...rest, gaze_defense: guard } };
  }
  return null;
}

/** Whether a declare step has nothing for anyone: the preview offers no member a spell, a slow weapon, or a move. */
export function nothingToDeclare(state: TacticalState): boolean {
  return state.options !== null && !state.options.members.some((option) => hasSomethingToDeclare(option));
}

/** Whether the battle is between rounds with nothing for anyone to declare, in a game with no referee. */
export function useNothingToDeclare(): boolean {
  const noReferee = useNoReferee();
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  return noReferee && view !== null && !view.round_open && state !== null && nothingToDeclare(state);
}

/**
 * Stores each kept guard as soon as a declare step begins, and starts the round once it has played out here and nobody
 * has anything to declare. One browser starts it, as {@link placeToStart} says.
 *
 * A guard that a browser sends counts as its person being back, so the browser of someone who is away sends nothing. A
 * friend who is here keeps up the guards of the members of whoever is away: the one who has their orders, and while nobody
 * has, each friend, who leaves alone what another has declared for the member.
 *
 * @returns Whether the round starts by itself now, so the action bar has no **Start round**. It is `false` after a guard
 *   or a start that failed, so someone can start it.
 */
export function useAutoRound(): boolean {
  const noReferee = useNoReferee();
  const alone = useAlone();
  const latest = useTableStore((s) => s.tactical);
  const mine = useControllableMembers();
  const permissions = usePermissionContext();
  const orders = useFriendOrders();
  const guards = useTacticalUi((s) => s.guards);
  const declarations = latest?.declarations;
  const own = useMemo(() => {
    // A round that has waited long gives a friend no say over a guard, because its player is here to choose it.
    const instead = { ...permissions, longWaits: [] };
    const others = (permissions.game?.view.party ?? []).map((member) => member.id);
    const able = [...mine, ...others.filter((id) => !mine.includes(id) && canStandIn(instead, id))];
    return able.filter((id) => {
      if (!orders.mayTake(id)) return true;
      const holder = orders.holderOf(id);
      if (holder !== null) return holder === permissions.userId;
      return guards[id] !== undefined || declarations?.[id] === undefined;
    });
  }, [mine, permissions, orders, guards, declarations]);
  const away = useAway();
  const userId = useTableUser()?.id ?? null;
  const here = userId !== null && !away.has(userId);
  const mayStart = useCanActForParty().allowed && here;
  const { state, fresh } = useTacticalSlice();
  const playing = useCombatUi((s) => s.playing);
  const undirected = useUndirectedTurn();
  const nothing = useNothingToDeclare();
  const { pending, store, startRound } = useDeclareCommands();

  // The guards follow the table's own state and not the board's, so a friend's start finds them stored.
  const next = noReferee && here && latest !== null ? guardToStore(latest, own, guards) : null;
  const nextKey =
    next === null || latest === null
      ? null
      : `${latest.revision}:${next.memberId}:${next.body.gaze_defense ?? ''}`;
  const latestRevision = latest?.revision ?? null;
  // The revision at which a guard wasn't stored or a start failed.
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (next === null || nextKey === null || pending || tried.current === nextKey) return;
    tried.current = nextKey;
    void store(next.memberId, next.body).then((result) => {
      if (result.status === 'failed') setFailedAt(latestRevision);
    });
  }, [next, nextKey, latestRevision, pending, store]);

  const options = latest?.options ?? null;
  const setGuardChoices = useTacticalUi((s) => s.setGuardChoices);
  useEffect(() => {
    if (!noReferee || options === null) return;
    setGuardChoices(
      Object.fromEntries(options.members.map((option) => [option.character_id, option.gaze_defenses])),
    );
  }, [noReferee, options, setGuardChoices]);

  const revision = state?.revision ?? null;
  const starts = nothing && revision !== null && failedAt !== revision;
  const due =
    starts &&
    mayStart &&
    fresh &&
    !playing &&
    !undirected &&
    !pending &&
    next === null &&
    state?.refusals.length === 0;
  const online = useTableStore((s) => s.online);
  const place = useMemo(() => placeToStart(permissions, online), [permissions, online]);
  const wait = alone ? 0 : FRIENDS_GUARD_MS + place * NEXT_STARTER_MS;
  // The wait goes on while other things on the table change.
  const start = useRef(startRound);
  useEffect(() => {
    start.current = startRound;
  }, [startRound]);
  useEffect(() => {
    if (!due) return;
    const timer = setTimeout(() => {
      void start.current({ byItself: true }).then((result) => {
        if (result.status === 'failed') setFailedAt(revision);
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [due, revision, wait]);
  return starts && state?.refusals.length === 0;
}
