/**
 * What a battle on the grid does by itself between rounds in a game with no referee: a round that nobody has anything to
 * declare for starts.
 */
import type { TacticalDeclaration } from '@bxvtt/shared/bxapi';
import type { TacticalDeclarationBody, TacticalState } from '@bxvtt/shared/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  canActForParty,
  useAway,
  useCanActForParty,
  useNoReferee,
  usePermissionContext,
  useTableStore,
  useTableUser,
  type PermissionContext,
} from '@/app';
import { useCombatUi } from '../state';
import { useUndirectedTurn } from './frameHooks';
import { useDeclareCommands, useTacticalSlice, useTacticalView } from './hooks';
import { hasSomethingToDeclare } from './model';
import { useTacticalUi } from './state';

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
 * Starts the round once it has played out here and nobody has anything to declare. One browser starts it, as
 * {@link placeToStart} says. The server declares each member's guard against a gaze when the declare step begins.
 *
 * @returns Whether the round starts by itself now, so the action bar has no **Start round**. It is `false` after a start
 *   that failed, so someone can start it.
 */
export function useAutoRound(): boolean {
  const noReferee = useNoReferee();
  const latest = useTableStore((s) => s.tactical);
  const permissions = usePermissionContext();
  const away = useAway();
  const userId = useTableUser()?.id ?? null;
  const here = userId !== null && !away.has(userId);
  const mayStart = useCanActForParty().allowed && here;
  const { state, fresh } = useTacticalSlice();
  const playing = useCombatUi((s) => s.playing);
  const undirected = useUndirectedTurn();
  const nothing = useNothingToDeclare();
  const { pending, startRound } = useDeclareCommands();
  // The revision at which a start failed.
  const [failedAt, setFailedAt] = useState<number | null>(null);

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
    starts && mayStart && fresh && !playing && !undirected && !pending && state?.refusals.length === 0;
  const online = useTableStore((s) => s.online);
  const place = useMemo(() => placeToStart(permissions, online), [permissions, online]);
  const wait = place * NEXT_STARTER_MS;
  // The wait goes on while other things on the table change.
  const start = useRef(startRound);
  useEffect(() => {
    start.current = startRound;
  }, [startRound]);
  // This browser starts a round once, so a start that failed never runs again before the screen hears of it.
  const tried = useRef<number | null>(null);
  useEffect(() => {
    if (!due) return;
    const timer = setTimeout(() => {
      if (tried.current === revision) return;
      tried.current = revision;
      void start.current({ byItself: true }).then((result) => {
        if (result.status === 'failed') setFailedAt(revision);
        // A restore starts the revisions again, so a later round can have the same one.
        else tried.current = null;
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [due, revision, wait]);
  return starts && state?.refusals.length === 0;
}
