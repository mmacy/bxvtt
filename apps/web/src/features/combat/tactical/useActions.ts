/**
 * Sends the actions of a turn beyond a move or a weapon attack, and asks the area preview what an aimed action
 * would cover. A refusal shows in the turn panel and is announced, as for the first commands of a turn.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { useTextContext } from '@/app';
import type { TacticalActionBody } from '@bxvtt/shared/protocol';
import {
  getApi,
  usePlayerView,
  useSendCommand,
  useTableStore,
  useTableStoreApi,
  type SendResult,
} from '@/app';
import {
  actionKey,
  areaAction,
  areaAnswer,
  pickCommit,
  refreshPick,
  deadOf,
  usePickState,
  type AreaAnswer,
  type Pick,
} from './pick';
import { heldGame, useFrame } from './frame';
import { useTacticalUi } from './state';
import { partyIdsOf } from './usePlayback';

export interface ActionCommands {
  /** Whether a command is on its way, so the controls wait. */
  pending: boolean;
  /** Sends `take_tactical_action` with the action. An accepted action ends any pick. */
  act: (action: TacticalActionBody) => Promise<SendResult>;
}

/** Sends one action of a member's turn. */
export function useActionCommands(): ActionCommands {
  const { send, pending } = useSendCommand();
  const setRefusal = useTacticalUi((s) => s.setRefusal);
  const setReselect = useTacticalUi((s) => s.setReselect);
  const cancelPick = usePickState((s) => s.cancelPick);
  const act = useCallback(
    async (action: TacticalActionBody): Promise<SendResult> => {
      setRefusal(null);
      const result = await send({ command_type: 'take_tactical_action', action }, { display: 'inline' });
      if (result.status === 'accepted') {
        setReselect(true);
        cancelPick();
      } else setRefusal(result.message);
      return result;
    },
    [send, setRefusal, setReselect, cancelPick],
  );
  return useMemo(() => ({ pending, act }), [pending, act]);
}

/** How long a moving pointer settles on a square before the area preview is asked about it. */
const SETTLE_MS = 90;

/** How long the area preview waits before it asks again after it failed. */
const RETRY_MS = 5000;

/** The revision of the battle's tactical state, which an area answer belongs to. */
export function useAreaRevision(): number | null {
  return useTableStore((s) => s.tactical?.revision ?? null);
}

/**
 * Asks the area preview about the pick's current action, once the aim has settled, and keeps the newest answer. It
 * asks again when the battle's state changes under the pick, and after a failure. It renders nothing. Mount it once
 * while a battle on the grid shows.
 */
export function useAreaDriver(): void {
  const store = useTableStoreApi();
  const pick = usePickState((s) => s.pick);
  const aim = usePickState((s) => s.aim);
  const setArea = usePickState((s) => s.setArea);
  const revision = useAreaRevision();
  const action = useMemo(() => areaAction(pick, aim), [pick, aim]);
  const key = actionKey(action, revision);
  useEffect(() => {
    if (action === null || key === null) {
      setArea(null);
      return;
    }
    const known = usePickState.getState().area;
    if (known?.key === key && !known.failed && known.result?.unavailable !== true) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (delay: number) => {
      timer = setTimeout(() => {
        getApi()
          .previewTacticalArea(store.getState().tableId, action)
          .then((result) => {
            if (!current) return;
            setArea({ key, result, failed: false });
            if (result.unavailable) ask(RETRY_MS);
          })
          .catch(() => {
            if (!current) return;
            setArea({ key, result: null, failed: true });
            ask(RETRY_MS);
          });
      }, delay);
    };
    ask(SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [action, key, setArea, store]);
}

/** The area preview's answer for the pick's current action at the current revision. */
export function useAreaAnswer(): AreaAnswer {
  const pick = usePickState((s) => s.pick);
  const aim = usePickState((s) => s.aim);
  const area = usePickState((s) => s.area);
  const revision = useAreaRevision();
  return useMemo(() => areaAnswer(pick, aim, area, revision), [pick, aim, area, revision]);
}

/** The IDs of everyone in the party, the companions whom the referee controls included. */
export function usePartyIds(): ReadonlySet<string> {
  const view = usePlayerView();
  return useMemo(() => new Set(partyIdsOf(view ?? undefined).all), [view]);
}

/**
 * Sends what a pick builds. Every send checks the state it reads now: the member's turn must still offer the
 * option, or the pick ends. `commit` sends only what Cast sends, when the area preview has answered for this aim at
 * this revision and doesn't refuse it.
 */
export function usePickCommit(): {
  send: (pick: Pick, action: TacticalActionBody) => void;
  commit: () => boolean;
} {
  const actions = useActionCommands();
  const store = useTableStoreApi();
  const party = usePartyIds();
  const ctx = useTextContext();
  const cancelPick = usePickState((s) => s.cancelPick);
  const send = useCallback(
    (pick: Pick, action: TacticalActionBody) => {
      const now = store.getState();
      // A state older than the game's is not one to send from.
      if (now.tactical === null || now.game === null || now.tactical.revision < now.game.revision) return;
      // Nor is one from which the board has yet to play a turn that the game took.
      if (heldGame(useFrame.getState().before, now.game) !== null) return;
      const { view } = now.game;
      const combatants = view.encounter?.tactical?.combatants ?? [];
      const fresh = refreshPick(pick, now.tactical.turns[pick.memberId], combatants, deadOf(view));
      if (fresh === null) {
        cancelPick();
        return;
      }
      if (action.targets?.some((id) => !fresh.candidates.includes(id))) return;
      void actions.act(action);
    },
    [actions, store, cancelPick],
  );
  const commit = useCallback((): boolean => {
    const { pick, aim, area } = usePickState.getState();
    if (!pick) return false;
    const revision = store.getState().tactical?.revision ?? null;
    const { action, ready } = pickCommit(pick, aim, areaAnswer(pick, aim, area, revision), party, ctx);
    if (!ready || action === null) return false;
    send(pick, action);
    return true;
  }, [store, party, ctx, send]);
  return { send, commit };
}
