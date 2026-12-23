import { useMemo, useState } from 'react';
import { useFeed, useGame, useTableStoreApi, useTableUser, useTextContext } from '@/app';
import { announcementFor } from '@/features/feed';

/**
 * Reads the result of what the reader did in an encounter. The story beside it shows the result and reads out only what
 * other people do. Renders a visually hidden live region.
 */
export function EncounterResult() {
  const store = useTableStoreApi();
  const feed = useFeed();
  const sessionId = useGame()?.session_id;
  const ctx = useTextContext();
  const selfId = useTableUser()?.id ?? null;
  // The meeting and everything before the panel opened has been read, or is history.
  const [openedAt] = useState(() => store.getState().feed.at(-1)?.seq ?? 0);
  const text = useMemo(() => {
    const newest = feed.findLast((entry) => entry.kind === 'game');
    if (newest === undefined || newest.seq <= openedAt || newest.session_id !== sessionId) return null;
    if (newest.user_id !== selfId) return null;
    return announcementFor(newest, {
      ctx,
      lens: false,
      selfId,
      nameOf: () => '',
      alone: true,
      mapShown: true,
      inFight: true,
    });
  }, [feed, openedAt, sessionId, ctx, selfId]);
  return (
    <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
      {text ?? ''}
    </div>
  );
}
