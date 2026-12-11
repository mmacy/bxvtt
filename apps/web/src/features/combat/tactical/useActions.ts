/**
 * Sends the actions of a turn beyond a move or a weapon attack, and asks the area preview what an aimed action
 * would cover. A refusal shows in the turn panel and is announced, as for the first commands of a turn.
 */
import { useCallback, useEffect, useMemo } from 'react';
import type { TacticalActionBody, TacticalAreaResult } from '@bxvtt/shared/protocol';
import { getApi, useParty, useSendCommand, useTableStoreApi, type SendResult } from '@/app';
import { actionKey, areaAction, usePickState } from './pick';
import { useTacticalUi } from './state';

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
      } else if (result.status === 'refused' || result.status === 'error') setRefusal(result.message);
      return result;
    },
    [send, setRefusal, setReselect, cancelPick],
  );
  return useMemo(() => ({ pending, act }), [pending, act]);
}

/** How long a moving pointer settles on a square before the area preview is asked about it. */
const SETTLE_MS = 90;

/**
 * Asks the area preview about the pick's current action, once the aim has settled, and keeps the newest answer. It
 * renders nothing. Mount it once while a battle on the grid shows.
 */
export function useAreaDriver(): void {
  const store = useTableStoreApi();
  const pick = usePickState((s) => s.pick);
  const aim = usePickState((s) => s.aim);
  const setArea = usePickState((s) => s.setArea);
  const action = useMemo(() => areaAction(pick, aim), [pick, aim]);
  const key = actionKey(action);
  useEffect(() => {
    if (action === null || key === null) {
      setArea(null);
      return;
    }
    if (usePickState.getState().area?.key === key) return;
    let current = true;
    const timer = setTimeout(() => {
      getApi()
        .previewTacticalArea(store.getState().tableId, action)
        .then((result) => {
          if (current) setArea({ key, result, failed: false });
        })
        .catch(() => {
          if (current) setArea({ key, result: null, failed: true });
        });
    }, SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [action, key, setArea, store]);
}

/** The area preview's answer for the pick's current action, or `null` while it is asked or not asked. */
export function useAreaAnswer(): { result: TacticalAreaResult | null; failed: boolean; asked: boolean } {
  const pick = usePickState((s) => s.pick);
  const aim = usePickState((s) => s.aim);
  const area = usePickState((s) => s.area);
  const key = actionKey(areaAction(pick, aim));
  if (key === null) return { result: null, failed: false, asked: false };
  if (area?.key !== key) return { result: null, failed: false, asked: true };
  return { result: area.result, failed: area.failed, asked: true };
}

/** The IDs of the party's members. */
export function usePartyIds(): ReadonlySet<string> {
  const party = useParty();
  return useMemo(() => new Set(party.map((member) => member.id)), [party]);
}
