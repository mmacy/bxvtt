/** What the party's last return to town brought, read from the events of its arrival and of its award. The screen adds nothing up. */
import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { awardLength, extendContextWithEntryNames, memberName, type TextContext } from '@bxvtt/shared/text';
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
  /** The `seq` of the feed entry that the card is about: the award's, or the arrival's when nothing was awarded. */
  seq: number;
  /** Whether the card is about the arrival, and not about an award that came later or alone. */
  arrived: boolean;
  /** The clock at the arrival, or `null` on a card about an award that came later. */
  clockRounds: number | null;
  startHour: number | null;
  /** The party's experience by its source, or `null` when the return brought no award. */
  sources: { treasure: number; monsters: number } | null;
  gains: MemberGain[];
  /** Who was dead at the arrival. It's empty on a card about a later award, and when the entry doesn't say. */
  dead: readonly { id: string; name: string }[];
}

type GameFeedEntry = Extract<FeedEntry, { kind: 'game' }>;
type Awarded = Extract<GameEntry['events'][number], { event_type: 'adventure_xp_award' }>;

/** An event of an entry, by its place in the entry. */
interface Found {
  entry: GameFeedEntry;
  index: number;
}

/** The last event that fits, and where it is. A referee's event is passed over, so everyone reads the same card. */
function lastEvent(
  entries: readonly GameFeedEntry[],
  fits: (event: GameEntry['events'][number]) => boolean,
): Found | null {
  for (const entry of [...entries].reverse()) {
    const index = entry.events.findLastIndex((event) => event.visibility !== 'referee' && fits(event));
    if (index !== -1) return { entry, index };
  }
  return null;
}

/** What each survivor gained from an award, with the level that came with it. */
function gainsOf(entry: GameFeedEntry, index: number, award: Awarded, ctx: TextContext): MemberGain[] {
  const after = entry.events.slice(index + 1);
  const length = awardLength(award, after, (event) => ({
    type: event.event_type,
    memberId: 'character_id' in event && typeof event.character_id === 'string' ? event.character_id : null,
  }));
  const own = after.slice(0, length);
  // The keys tell these levels from others in the same entry, so they count from the entry's first event.
  const levels = levelGains(entry.events, ctx, String(entry.seq)).filter((level) =>
    own.some((_event, at) => level.key === `${entry.seq}-${index + 1 + at}`),
  );
  return own.flatMap((event) =>
    event.event_type !== 'xp_awarded'
      ? []
      : [
          {
            memberId: event.character_id,
            name: memberName(event.character_id, ctx),
            gained: event.gained ?? event.modified_award,
            level: levels.find((level) => level.memberId === event.character_id) ?? null,
          },
        ],
  );
}

/**
 * Finds the party's last return to town, unless the party has left town again since. The award can come with the
 * arrival, or with a later command that ends the expedition. One command can take the party to town and out again, so the
 * events of an entry count in their order.
 *
 * @param feed - The feed, oldest first.
 * @param sessionId - The game on screen. A restored save starts another game, whose feed keeps the first one's entries, and
 *   whose own entries can have an award with no arrival.
 * @param ctx - The text context, which names the members.
 */
export function lastHomecoming(
  feed: readonly FeedEntry[],
  sessionId: string | null,
  ctx: TextContext,
): Homecoming | null {
  const entries = feed.filter(
    (entry): entry is GameFeedEntry => entry.kind === 'game' && entry.session_id === sessionId,
  );
  const place = lastEvent(entries, (event) => event.event_type === 'location_entered');
  const entered = place?.entry.events[place.index];
  if (entered?.event_type === 'location_entered' && entered.location_kind !== 'town') return null;
  const found = lastEvent(entries, (event) => event.event_type === 'adventure_xp_award');
  const inStay =
    found !== null &&
    (place === null ||
      found.entry.seq > place.entry.seq ||
      (found.entry === place.entry && found.index > place.index));
  const award = inStay ? found : null;
  const about = award?.entry ?? place?.entry;
  if (about === undefined) return null;
  const atArrival = about === place?.entry;
  const event = award?.entry.events[award.index];
  const awarded = event?.event_type === 'adventure_xp_award' ? event : null;
  return {
    seq: about.seq,
    arrived: atArrival,
    clockRounds: atArrival ? (about.clock_rounds ?? null) : null,
    startHour: atArrival ? (about.start_hour ?? null) : null,
    sources: awarded === null ? null : { treasure: awarded.treasure_xp, monsters: awarded.monster_xp },
    gains:
      award === null || awarded === null
        ? []
        : gainsOf(award.entry, award.index, awarded, extendContextWithEntryNames(ctx, award.entry.names)),
    dead: atArrival ? (about.dead_on_arrival ?? []) : [],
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
