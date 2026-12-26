/**
 * Who can wake whom, read from bxapi's `PlayerView.wake_member_rejections`. The map is keyed by the sleeper and then
 * by the member who wakes them, and an empty list means bxapi accepts that pair now. Nothing here decides who may
 * wake whom or what kind of sleep can be ended.
 */
import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import { useCallback, useMemo, useState } from 'react';
import {
  canSendCommand,
  useBoardBehind,
  useParty,
  usePermissionContext,
  usePlayerView,
  useSendCommand,
} from '@/app';

/** One way to wake a sleeper: a member who wakes them, and the viewer may act for. */
export interface WakePair {
  sleeper: MemberView;
  waker: MemberView;
}

/**
 * The pairs bxapi accepts and the viewer may send, in marching order, sleepers first.
 *
 * @param map - The view's `wake_member_rejections`, which a view from a stored game lacks.
 * @param party - The party in marching order.
 * @param mayAct - Whether the viewer may act for a member.
 */
export function wakePairs(
  map: PlayerView['wake_member_rejections'] | undefined,
  party: readonly MemberView[],
  mayAct: (memberId: string) => boolean,
): WakePair[] {
  if (map === undefined) return [];
  return party.flatMap((sleeper) =>
    party.flatMap((waker) =>
      map[sleeper.id]?.[waker.id]?.length === 0 && mayAct(waker.id) ? [{ sleeper, waker }] : [],
    ),
  );
}

/** The pairs on offer now, and the way to send one. */
export interface Waking {
  pairs: readonly WakePair[];
  /** The sleeper a request is on its way for, or `null`. */
  waking: string | null;
  /** Sends `wake_member`. A refusal reaches the sender as a toast. */
  wake: (pair: WakePair) => Promise<void>;
}

/**
 * The ways to wake a sleeper now, for the party panel and the encounter panel. There are none while the board is behind the
 * game, so they never tell who a round puts to sleep or that the fight is over.
 */
export function useWaking(): Waking {
  const party = useParty();
  const view = usePlayerView();
  const permissions = usePermissionContext();
  const { send } = useSendCommand();
  const [waking, setWaking] = useState<string | null>(null);
  const behind = useBoardBehind();
  const map: PlayerView['wake_member_rejections'] | undefined = behind
    ? undefined
    : view?.wake_member_rejections;
  const pairs = useMemo(
    () => wakePairs(map, party, (id) => canSendCommand(permissions, 'wake_member', id).allowed),
    [map, party, permissions],
  );
  const wake = useCallback(
    async ({ sleeper, waker }: WakePair) => {
      setWaking(sleeper.id);
      try {
        await send({ command_type: 'wake_member', character_id: waker.id, target_id: sleeper.id });
      } finally {
        setWaking(null);
      }
    },
    [send],
  );
  return { pairs, waking, wake };
}
