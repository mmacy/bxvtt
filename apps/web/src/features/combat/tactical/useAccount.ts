/**
 * Builds the monsters' account from the feed entries that run the monsters' turns, and shows it when their playback
 * has finished or been skipped. A player's account comes from the player's copy of the events. The account stays
 * until the person closes it, the monsters act again, or the next round starts.
 */
import { memberTest, redactForPlayers, type GameEntry } from '@bxvtt/shared/protocol';
import { useEffect, useRef } from 'react';
import { useFeed, useGame, useRefereeLens, useTextContext } from '@/app';
import { monstersAccount } from './account';
import { useFrame } from './frame';
import { useTacticalView } from './hooks';
import { useTacticalUi } from './state';

/** How long an account waits for a playback that never starts, in milliseconds. */
export const ACCOUNT_GRACE_MS = 1500;

/**
 * Watches the feed for the entry whose monsters' turns just ran. Mount it once, with the stage.
 *
 * @param playing - Whether events are playing on the board.
 */
export function useMonstersAccount(playing: boolean): void {
  const feed = useFeed();
  const game = useGame();
  const lens = useRefereeLens();
  const ctx = useTextContext();
  const view = useTacticalView();
  const showAccount = useFrame((s) => s.showAccount);
  const closeAccount = useFrame((s) => s.closeAccount);
  const setPlayingTurn = useFrame((s) => s.setPlayingTurn);
  const announce = useTacticalUi((s) => s.announce);
  const sessionId = game?.session_id ?? null;
  const party = game?.view.party;

  // The entries in the feed when the screen mounted were played, or never will be.
  const lastSeq = useRef(feed.at(-1)?.seq ?? 0);
  const pending = useRef<string[] | null>(null);
  const sawPlaying = useRef(false);
  const live = useRef({ ctx, lens, party });
  useEffect(() => {
    live.current = { ctx, lens, party };
  });

  useEffect(() => {
    const newest = feed.at(-1)?.seq ?? 0;
    if (newest <= lastSeq.current) return;
    const arrived = feed.filter(
      (entry): entry is GameEntry =>
        entry.kind === 'game' && entry.seq > lastSeq.current && entry.session_id === sessionId,
    );
    lastSeq.current = newest;
    for (const entry of arrived) {
      const { ctx: names, lens: seeAll, party: members } = live.current;
      const events = seeAll
        ? entry.events
        : redactForPlayers(
            entry.events.filter((event) => event.visibility !== 'referee'),
            [],
            memberTest((members ?? []).map((member) => member.id)),
          ).events;
      const lines = monstersAccount(events, names);
      if (lines.length > 0) {
        pending.current = lines;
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
      const lines = pending.current;
      if (lines === null) return;
      pending.current = null;
      showAccount(lines);
      announce(lines.join(' '));
    };
    if (pending.current !== null && sawPlaying.current) {
      reveal();
      return;
    }
    if (pending.current === null) return;
    const timer = setTimeout(reveal, ACCOUNT_GRACE_MS);
    return () => clearTimeout(timer);
  }, [playing, feed, showAccount, announce]);

  // No monster's turn is playing once playback is over.
  useEffect(() => {
    if (!playing) setPlayingTurn(null);
  }, [playing, setPlayingTurn]);

  // The next round closes the account of the last one.
  const roundKey = view === null ? null : `${view.round}:${view.round_open}`;
  useEffect(() => {
    if (pending.current === null) closeAccount();
  }, [roundKey, closeAccount]);
}
