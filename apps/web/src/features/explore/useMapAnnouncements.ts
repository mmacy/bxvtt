/**
 * Polite announcements of what other people do on the map: a ping, a new pin, or a new drawing, and the dawn or dusk
 * that changes the map's light. Screen reader users hear them, because the canvas can't speak.
 */
import type { Annotation, FeedEntry, GameEvent } from '@bxvtt/shared/protocol';
import { describeEvent, emptyContext } from '@bxvtt/shared/text';
import { useState } from 'react';
import { playedFeed, useFeed, useMembers, usePings, useTableUser } from '@/app';
import { pingText, type LevelNames, type LevelPlace } from './levelNames';

/** A dawn or dusk to announce: its feed line, and whether it is day after it. */
interface DaylightChange {
  line: string;
  daytime: boolean;
}

/** The last dawn or dusk on the party's level in entries after `afterSeq`, or `null`. */
function daylightChange(feed: readonly FeedEntry[], afterSeq: number): DaylightChange | null {
  let change: DaylightChange | null = null;
  for (const entry of feed) {
    if (entry.kind !== 'game' || entry.seq <= afterSeq) continue;
    for (const event of entry.events as GameEvent[]) {
      if (
        event.event_type === 'light' &&
        (event.code === 'exploration.light.dawn' || event.code === 'exploration.light.dusk')
      ) {
        change = {
          line: describeEvent(event, emptyContext()).text,
          daytime: event.code === 'exploration.light.dawn',
        };
      }
    }
  }
  return change;
}

/** The feed line of the last dawn or dusk on the party's level in entries after `afterSeq`, or `null`. */
export function daylightLine(feed: readonly FeedEntry[], afterSeq: number): string | null {
  return daylightChange(feed, afterSeq)?.line ?? null;
}

/** Added to a repeated sentence, so the live region's text changes. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

export interface AnnouncementInput {
  /** Every annotation of the level shown, or `null` while they load. */
  items: readonly Annotation[] | null;
  /** The level shown, as `{dungeon}:{level}`, so a level change doesn't announce the new level's marks. */
  levelKey: string | null;
  /** The level shown, to name another level or dungeon in a ping's announcement, or `null` for none. */
  level: LevelPlace | null;
  /** The names that name the ping's level or dungeon. */
  names: LevelNames;
  /** Pin numbers by pin ID, as the map draws them. */
  pinLabels: ReadonlyMap<string, string>;
  /**
   * Whether it is day at the moment the map shows, from `useShownClock`, or `null` when no view states it. During a
   * battle's playback it is the playback's moment, so a dawn or dusk is announced when the playback reaches it.
   */
  daytime: boolean | null;
}

/**
 * The latest announcement. Each new text replaces the last. A repeat of the same sentence gets a trailing
 * no-break space so the live region still changes and speaks again. A dawn or dusk waits until the map shows it,
 * as the darkness and the light chip do, so a battle's playback doesn't announce it early.
 */
export function useMapAnnouncements({
  items,
  levelKey,
  level,
  names,
  pinLabels,
  daytime,
}: AnnouncementInput): string {
  const me = useTableUser();
  const members = useMembers();
  const pings = usePings();
  const feed = useFeed();
  const latestSeq = feed.at(-1)?.seq ?? 0;
  const [seenSeq, setSeenSeq] = useState(latestSeq);
  const [text, setText] = useState('');
  const [seen, setSeen] = useState<{ levelKey: string | null; items: readonly Annotation[] | null }>({
    levelKey,
    items,
  });
  const [seenPings, setSeenPings] = useState(pings);
  const [pendingDaylight, setPendingDaylight] = useState<DaylightChange | null>(null);

  const name = (userId: string) => members.find((member) => member.user_id === userId)?.name ?? 'Someone';
  const say = (next: string) => setText((current) => (current === next ? `${next}${NO_BREAK_SPACE}` : next));

  // Changes are checked during render, as React recommends for state that follows the store.
  if (seen.items !== items || seen.levelKey !== levelKey) {
    if (seen.levelKey === levelKey && seen.items !== null && items !== null) {
      const before = new Set(seen.items.map((item) => item.id));
      const added = items.filter((item) => !before.has(item.id) && item.author_id !== me?.id);
      const last = added.at(-1);
      if (last?.kind === 'pin') {
        const label = pinLabels.get(last.id);
        const note = last.text ? `: ${last.text}` : '.';
        say(`${name(last.author_id)} added ${label ? `pin ${label}` : 'a pin'}${note}`);
      } else if (last?.kind === 'stroke') {
        say(`${name(last.author_id)} drew on the map.`);
      }
    }
    setSeen({ levelKey, items });
  }
  if (seenPings !== pings) {
    const before = new Set(seenPings.map((ping) => ping.id));
    const fresh = pings.filter((ping) => !before.has(ping.id) && ping.user_id !== me?.id).at(-1);
    if (fresh) {
      say(
        pingText(names, name(fresh.user_id), level, {
          dungeonId: fresh.dungeon_id,
          levelNumber: fresh.level_number,
        }),
      );
    }
    setSeenPings(pings);
  }
  if (seenSeq !== latestSeq) {
    // The first load of the feed is history, not news.
    const change = seenSeq === 0 ? null : daylightChange(playedFeed(feed), seenSeq);
    if (change !== null) setPendingDaylight(change);
    setSeenSeq(latestSeq);
  }
  // A dawn or dusk is announced once the map shows its light, or at once when no view states day or night.
  if (pendingDaylight !== null && (daytime === null || daytime === pendingDaylight.daytime)) {
    say(pendingDaylight.line);
    setPendingDaylight(null);
  }
  return text;
}
