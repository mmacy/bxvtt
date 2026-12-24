import { useMemo, useState } from 'react';
import {
  isChaseEntry,
  useFeed,
  useGame,
  useNoReferee,
  useReduceMotion,
  useTableStoreApi,
  useTableUser,
  useTextContext,
} from '@/app';
import { announcementFor } from '@/features/feed';
import { lineTellsEnd } from './encounterEnd';

/**
 * Reads the result of what the reader did in an encounter. The story beside it shows the result and reads out only what
 * other people do. The panel's strip reads a chase as it plays, so this reads one only with reduced motion. In a game with
 * no referee the line beside the actions reads what a thing did and how the encounter ended, so this leaves both out.
 * Renders a visually hidden live region.
 */
export function EncounterResult() {
  const store = useTableStoreApi();
  const feed = useFeed();
  const sessionId = useGame()?.session_id;
  const ctx = useTextContext();
  const noReferee = useNoReferee();
  const reduce = useReduceMotion();
  const selfId = useTableUser()?.id ?? null;
  // The meeting and everything before the panel opened has been read, or is history.
  const [openedAt] = useState(() => store.getState().feed.at(-1)?.seq ?? 0);
  const text = useMemo(() => {
    const newest = feed.findLast((entry) => entry.kind === 'game');
    if (newest === undefined || newest.seq <= openedAt || newest.session_id !== sessionId) return null;
    if (newest.user_id !== selfId) return null;
    if (isChaseEntry(newest)) {
      if (!reduce) return null;
    } else if (lineTellsEnd(store.getState(), newest)) return null;
    if (noReferee && newest.command_type === 'use_feature') return null;
    return announcementFor(newest, {
      ctx,
      lens: false,
      selfId,
      nameOf: () => '',
      alone: true,
      mapShown: true,
      inFight: true,
    });
  }, [feed, openedAt, sessionId, ctx, noReferee, reduce, selfId, store]);
  return (
    <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
      {text ?? ''}
    </div>
  );
}
