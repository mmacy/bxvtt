/**
 * Builds the monsters' account from the feed entries that run the monsters' turns, and shows it when their playback
 * has finished or been skipped. A player's account comes from the player's copy of the events. The account stays
 * until the person closes it, the monsters act again, or the next round starts. The entry that opened the battle with
 * the monsters' turns already played makes the first account, after the board has played it.
 */
import type { GameEntry } from '@bxvtt/shared/protocol';
import { useEffect, useRef } from 'react';
import { moveToGrid, useFeed, useGame, useRefereeLens, useTextContext } from '@/app';
import { type AccountPart, monsterActed, monstersAccount } from './account';
import { useFrame } from './frame';
import { viewerEvents } from './playbackOpening';
import { useLatestTacticalView } from './hooks';
import { partyIdsOf } from './usePlayback';
import { useTacticalUi } from './state';

/** How long an account waits for a playback that never starts, in milliseconds. */
export const ACCOUNT_GRACE_MS = 1500;

/**
 * Watches the feed for the entry whose monsters' turns just ran. Mount it once, with the stage.
 *
 * @param playing - Whether events are playing on the board.
 * @param opening - The entry that opened the battle with the monsters' turns already played, which the board plays
 *   when the screen mounts, or `null`.
 */
export function useMonstersAccount(playing: boolean, opening: GameEntry | null = null): void {
  const feed = useFeed();
  const game = useGame();
  const lens = useRefereeLens();
  const ctx = useTextContext();
  // The table's own round, because the account of the round that opens shows as the panel stops holding.
  const view = useLatestTacticalView();
  const showAccount = useFrame((s) => s.showAccount);
  const closeAccount = useFrame((s) => s.closeAccount);
  const setPlayingTurn = useFrame((s) => s.setPlayingTurn);
  const announceResult = useTacticalUi((s) => s.announceResult);
  const sessionId = game?.session_id ?? null;
  const partyIds = partyIdsOf(game?.view);

  // The entries in the feed when the screen mounted were played, or never will be, but for the opening.
  const lastSeq = useRef(feed.at(-1)?.seq ?? 0);
  // The events of every entry whose monsters' turns have not shown yet, which make one account.
  const pending = useRef<AccountPart[] | null>(
    opening === null
      ? null
      : [
          {
            events: viewerEvents(opening, lens, partyIds.all, partyIds.hidden),
            hitPointsBefore: opening.hit_points_before,
          },
        ],
  );
  const sawPlaying = useRef(false);
  const revision = game?.revision ?? 0;
  const live = useRef({ ctx, lens, partyIds, revision });
  useEffect(() => {
    live.current = { ctx, lens, partyIds, revision };
  });

  useEffect(() => {
    const newest = feed.at(-1)?.seq ?? 0;
    if (newest <= lastSeq.current) return;
    const arrived = feed.filter(
      (entry): entry is GameEntry =>
        entry.kind === 'game' &&
        entry.seq > lastSeq.current &&
        entry.session_id === sessionId &&
        moveToGrid(entry) === null,
    );
    lastSeq.current = newest;
    for (const entry of arrived) {
      const { lens: seeAll, partyIds: ids } = live.current;
      const events = viewerEvents(entry, seeAll, ids.all, ids.hidden);
      if (events.some(monsterActed)) {
        pending.current = [...(pending.current ?? []), { events, hitPointsBefore: entry.hit_points_before }];
        sawPlaying.current = false;
      }
    }
  }, [feed, sessionId]);

  // The account shows once the playback it belongs to is over, or after a short wait when none starts.
  useEffect(() => {
    if (playing) {
      sawPlaying.current = true;
      return;
    }
    const reveal = () => {
      const parts = pending.current;
      if (parts === null) return;
      pending.current = null;
      const lines = monstersAccount(parts, live.current.ctx);
      showAccount(lines);
      // A member's turn can start in the same moment, and a screen reader hears both.
      if (lines.length > 0) announceResult(lines.join(' '), live.current.revision);
    };
    if (pending.current !== null && sawPlaying.current) {
      reveal();
      return;
    }
    if (pending.current === null) return;
    const timer = setTimeout(reveal, ACCOUNT_GRACE_MS);
    return () => clearTimeout(timer);
  }, [playing, feed, showAccount, announceResult]);

  // No monster's turn is playing once playback is over.
  useEffect(() => {
    if (!playing) setPlayingTurn(null);
  }, [playing, setPlayingTurn]);

  // The next round to open closes the account of the one before. A round closing does not.
  const openRound = view?.round_open ? view.round : null;
  const lastOpen = useRef(openRound);
  useEffect(() => {
    if (openRound === null || openRound === lastOpen.current) return;
    lastOpen.current = openRound;
    if (pending.current === null) closeAccount();
  }, [openRound, closeAccount]);
}
