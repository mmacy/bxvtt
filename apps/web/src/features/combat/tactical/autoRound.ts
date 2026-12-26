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
import { useTacticalUi, type GazeGuard, type GuardChoice } from './state';

/**
 * How long a round that starts by itself waits for friends' guards to be stored, in milliseconds. A tab that doesn't show
 * waits as long for the tab that does.
 */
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

/** What {@link useAutoRound} knows before it has seen a declare step. */
const NOTHING_SETTLED = { step: null, ids: [] };

/** The body that stores a declaration as it stands, without the member's ID. */
export function bodyOf(declaration: TacticalDeclaration | undefined): TacticalDeclarationBody {
  if (!declaration) return {};
  return Object.fromEntries(
    Object.entries(declaration).filter(
      ([key, value]) => key !== 'character_id' && value != null && value !== false,
    ),
  );
}

/** The guard the person chose for a member in this tab, or `undefined` when they chose none since the last declare step. */
function chosenGuard(
  memberId: string,
  state: TacticalState,
  guards: Readonly<Record<string, GuardChoice>>,
): GazeGuard | null | undefined {
  const choice = guards[memberId];
  return choice?.round === state.round ? choice.guard : undefined;
}

/** The guard a member keeps up: the person's choice in the turn panel this round, and otherwise the last round's. */
export function keptGuard(
  memberId: string,
  state: TacticalState,
  guards: Readonly<Record<string, GuardChoice>>,
): GazeGuard | null {
  const chosen = chosenGuard(memberId, state, guards);
  return chosen === undefined ? (state.previous[memberId]?.gaze_defense ?? null) : chosen;
}

/** The members whose guard needs nothing more from this tab: what is stored has the person's choice, if they made one. */
function settledMembers(state: TacticalState, guards: Readonly<Record<string, GuardChoice>>): string[] {
  return Object.entries(state.declarations).flatMap(([memberId, declaration]) => {
    const chosen = chosenGuard(memberId, state, guards);
    return chosen === undefined || chosen === (declaration.gaze_defense ?? null) ? [memberId] : [];
  });
}

/** A guard that a browser stores for a member. */
export interface GuardToStore {
  memberId: string;
  /** What to store, or `null` to clear what is stored, so a member with something to declare stays undecided. */
  body: TacticalDeclarationBody | null;
  /** Whether nobody chose it in this tab, so it only keeps up the last round's guard and replaces nothing. */
  byItself: boolean;
}

/**
 * The first of the person's own members whose guard this tab has to store. `null` when there is none, or while a round is
 * open.
 *
 * A tab stores last round's guard only for a member who has nothing stored, and it replaces what is stored only with a
 * guard that the person chose in this tab. The person can have other tabs open, and every tab follows the same rule, so
 * a choice in any of them holds, and no tab has to know which others are open or awake.
 *
 * @param state - The battle's state.
 * @param own - The members whose guards the person keeps up.
 * @param guards - What the person chose in this tab.
 * @param settled - The members who need nothing more in this declare step, even after someone clears what was stored.
 */
export function guardToStore(
  state: TacticalState,
  own: readonly string[],
  guards: Readonly<Record<string, GuardChoice>>,
  settled: readonly string[],
): GuardToStore | null {
  if (!state.active || state.round_open) return null;
  for (const option of state.options?.members ?? []) {
    const memberId = option.character_id;
    if (!own.includes(memberId) || settled.includes(memberId)) continue;
    const declaration = state.declarations[memberId];
    const byItself = chosenGuard(memberId, state, guards) === undefined;
    if (byItself && declaration !== undefined) continue;
    const guard = keptGuard(memberId, state, guards);
    if (guard !== null && !option.gaze_defenses.includes(guard)) continue;
    const { gaze_defense: stored = null, ...rest } = bodyOf(declaration);
    if (guard !== null) {
      if (stored !== guard) return { memberId, body: { ...rest, gaze_defense: guard }, byItself };
      continue;
    }
    const undecided = Object.keys(rest).length === 0 && hasSomethingToDeclare(option);
    // Another tab is about to store the last round's guard, unless the member has a declaration before it does.
    const before = declaration === undefined && state.previous[memberId]?.gaze_defense != null && !undecided;
    if (stored !== null || before) return { memberId, body: undecided ? null : rest, byItself };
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
 * has, each friend. {@link guardToStore} says when a guard gives way to what is stored.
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
  const own = useMemo(() => {
    // A round that has waited long gives a friend no say over a guard, because its player is here to choose it.
    const instead = { ...permissions, longWaits: [] };
    const others = (permissions.game?.view.party ?? []).map((member) => member.id);
    const able = [...mine, ...others.filter((id) => !mine.includes(id) && canStandIn(instead, id))];
    return able.filter((id) => {
      if (!orders.mayTake(id)) return true;
      const holder = orders.holderOf(id);
      return holder === null || holder === permissions.userId;
    });
  }, [mine, permissions, orders]);
  const away = useAway();
  const userId = useTableUser()?.id ?? null;
  const here = userId !== null && !away.has(userId);
  const mayStart = useCanActForParty().allowed && here;
  const { state, fresh } = useTacticalSlice();
  const playing = useCombatUi((s) => s.playing);
  const undirected = useUndirectedTurn();
  const nothing = useNothingToDeclare();
  const { pending, store, clear, startRound } = useDeclareCommands();

  // The guards follow the table's own state and not the board's, so a friend's start finds them stored.
  const [settled, setSettled] = useState<{ step: number | null; ids: readonly string[] }>(NOTHING_SETTLED);
  const step = latest?.active === true && !latest.round_open ? latest.round : null;
  const known = settled.step === step ? settled.ids : [];
  const fresher =
    latest === null || step === null
      ? []
      : settledMembers(latest, guards).filter((memberId) => !known.includes(memberId));
  if (settled.step !== step || fresher.length > 0) setSettled({ step, ids: [...known, ...fresher] });
  const next = noReferee && here && latest !== null ? guardToStore(latest, own, guards, known) : null;
  const nextKey =
    next === null || latest === null
      ? null
      : `${latest.revision}:${next.memberId}:${next.body?.gaze_defense ?? ''}`;
  const latestRevision = latest?.revision ?? null;
  // The revision at which a guard wasn't stored or a start failed.
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (next === null || nextKey === null || pending || tried.current === nextKey) return;
    tried.current = nextKey;
    const { memberId, body, byItself } = next;
    void (body === null ? clear(memberId) : store(memberId, body, byItself)).then((result) => {
      if (result.status === 'failed') setFailedAt(latestRevision);
    });
  }, [next, nextKey, latestRevision, pending, store, clear]);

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
  // The wait goes on while other things on the table change.
  const start = useRef(startRound);
  useEffect(() => {
    start.current = startRound;
  }, [startRound]);
  useEffect(() => {
    if (!due) return;
    // A guard that the person chose in the tab that shows gets there before a tab behind it starts the round.
    const wait =
      alone && document.visibilityState !== 'hidden' ? 0 : FRIENDS_GUARD_MS + place * NEXT_STARTER_MS;
    const timer = setTimeout(() => {
      void start.current({ byItself: true }).then((result) => {
        if (result.status === 'failed') setFailedAt(revision);
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [due, revision, alone, place]);
  return starts && state?.refusals.length === 0;
}
