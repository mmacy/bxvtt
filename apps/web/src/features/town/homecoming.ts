/** What the party's last return to town brought, read from the return's own events. The screen adds nothing up. */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import { extendContextWithEntryNames, memberName, type TextContext } from '@bxvtt/shared/text';
import { useCallback, useMemo, useState } from 'react';
import { scopedStorage, useFeed, useGame, useTextContext } from '@/app';
import { levelGains, type LevelGain } from '@/features/sheet';

/** One member's experience, with the level it brought. */
export interface MemberGain {
  memberId: string;
  name: string;
  gained: number;
  level: LevelGain | null;
}

/** The return that the card on the town square is about. */
export interface Homecoming {
  /** The `seq` of the return's feed entry. */
  seq: number;
  clockRounds: number | null;
  startHour: number | null;
  /** The party's experience by its source, or `null` when the return brought no award. */
  sources: { treasure: number; monsters: number } | null;
  gains: MemberGain[];
}

/**
 * Finds the party's last return to town, unless the party has set out again since.
 *
 * @param feed - The feed, oldest first.
 * @param sessionId - The game on screen. A restored save starts another game, whose feed keeps the first one's entries.
 * @param ctx - The text context, which names the members.
 */
export function lastHomecoming(
  feed: readonly FeedEntry[],
  sessionId: string | null,
  ctx: TextContext,
): Homecoming | null {
  const entry = feed.findLast(
    (other): other is Extract<FeedEntry, { kind: 'game' }> =>
      other.kind === 'game' &&
      (other.command_type === 'travel_to_town' || other.command_type === 'enter_dungeon'),
  );
  if (entry === undefined || entry.command_type !== 'travel_to_town' || entry.session_id !== sessionId)
    return null;
  const named = extendContextWithEntryNames(ctx, entry.names);
  const levels = levelGains(entry.events, named, String(entry.seq));
  let sources: Homecoming['sources'] = null;
  const gains: MemberGain[] = [];
  for (const event of entry.events) {
    if (event.visibility === 'referee') continue;
    if (event.event_type === 'adventure_xp_award')
      sources = { treasure: event.treasure_xp, monsters: event.monster_xp };
    if (event.event_type === 'xp_awarded')
      gains.push({
        memberId: event.character_id,
        name: memberName(event.character_id, named),
        gained: event.gained ?? event.modified_award,
        level: levels.find((level) => level.memberId === event.character_id) ?? null,
      });
  }
  return {
    seq: entry.seq,
    clockRounds: entry.clock_rounds ?? null,
    startHour: entry.start_hour ?? null,
    sources,
    gains,
  };
}

const closedReturns = scopedStorage('town');

/**
 * The party's last return to town, and whether its card is still open. The browser remembers which return the reader
 * closed, so the card stays closed after a reload.
 */
export function useHomecoming(): { homecoming: Homecoming | null; open: boolean; close: () => void } {
  const feed = useFeed();
  const ctx = useTextContext();
  const sessionId = useGame()?.session_id ?? null;
  const homecoming = useMemo(() => lastHomecoming(feed, sessionId, ctx), [feed, sessionId, ctx]);
  const key = `returned.${sessionId ?? ''}`;
  const [closed, setClosed] = useState(() => closedReturns.read(key));
  const seq = homecoming?.seq ?? null;
  const close = useCallback(() => {
    closedReturns.write(key, seq);
    setClosed(seq);
  }, [key, seq]);
  return { homecoming, open: homecoming !== null && closed !== seq, close };
}
