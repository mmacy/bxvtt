import { formatClockReading, formatGameClock, levelLabel } from '@bxvtt/shared/text';
import type { PlayerView } from '@bxvtt/shared/protocol';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useStoryFeed, useGame, usePlayerView, useReduceMotion, useTableId, useTableUser } from '@/app';
import { Badge, EmptyState, Parchment, Prose, SegmentedControl } from '@/ui';
import type { ChronicleOrder } from './model/storage';
import {
  journalEntriesAfter,
  markJournalRead,
  setJournalViewing,
  unreadJournalIndexes,
  useUnreadJournal,
} from './model/unread';
import styles from './journal.module.css';

interface Day {
  label: string;
  entries: Array<{ key: string; time: string; text: string; speaker: string | null; unread: boolean }>;
}

interface PlaceLevel {
  key: string;
  label: string;
  description: string;
}

interface Place {
  id: string;
  name: string;
  description: string;
  levels: PlaceLevel[];
}

function hasText(text: string): boolean {
  return text.trim() !== '';
}

/**
 * The places the party has reached, from the player view: each entered dungeon in the adventure's order, and under
 * it each reached level with a name or a text, by number. A level with neither is left out.
 */
function reachedPlaces(dungeons: PlayerView['dungeons'], explored: PlayerView['explored']): Place[] {
  return dungeons.map((dungeon) => ({
    id: dungeon.id,
    name: hasText(dungeon.name) ? dungeon.name : 'The dungeon',
    description: dungeon.description,
    levels: explored
      .filter(
        (level) => level.dungeon_id === dungeon.id && (hasText(level.name) || hasText(level.description)),
      )
      .sort((a, b) => a.level_number - b.level_number)
      .map((level) => ({
        key: `${level.dungeon_id}:${level.level_number}`,
        label: levelLabel(level.name, level.level_number),
        description: level.description,
      })),
  }));
}

function splitClock(rounds: number, startHour: number | null): { day: string; time: string } {
  if (startHour === null) {
    // An elapsed reading: the day heading counts whole days from the start, and each entry reads `8 hours in`.
    const day = formatGameClock(rounds).split(', ')[0] ?? '';
    return { day, time: formatClockReading(rounds) };
  }
  const text = formatGameClock(rounds, { startHour });
  const comma = text.indexOf(', ');
  return comma === -1 ? { day: text, time: '' } : { day: text.slice(0, comma), time: text.slice(comma + 2) };
}

/**
 * The journal's entries that the reader hasn't read, by index. They stay marked while the section is on screen, and
 * count as read when the reader leaves the section or the tab.
 */
function useReadOnLeave(journal: ReadonlyArray<{ rounds: number; text: string; speaker?: string | null }>) {
  const tableId = useTableId();
  const { entries: feed, settled } = useStoryFeed();
  const selfId = useTableUser()?.id ?? null;
  const sessionId = useGame()?.session_id ?? null;
  const { lastRead } = useUnreadJournal();
  // The entries unread when the section opened stay marked while it shows, with any that arrive meanwhile.
  const [shownFrom] = useState(lastRead);
  const last = feed.length === 0 ? null : settled;
  const newest = useRef(last);
  useEffect(() => {
    newest.current = last;
  }, [last]);
  useEffect(() => {
    setJournalViewing(true);
    return () => {
      setJournalViewing(false);
      if (newest.current !== null) markJournalRead(tableId, newest.current);
    };
  }, [tableId]);
  return useMemo(
    () =>
      shownFrom === null
        ? new Set<number>()
        : unreadJournalIndexes(journal, journalEntriesAfter(feed, shownFrom, selfId, sessionId)),
    [journal, feed, shownFrom, selfId, sessionId],
  );
}

/** The session journal on parchment, opening with the adventure and its town. */
export function Chronicle({
  order,
  onOrderChange,
}: {
  order: ChronicleOrder;
  onOrderChange: (order: ChronicleOrder) => void;
}) {
  const view = usePlayerView();
  const startHour = useGame()?.start_hour ?? null;
  const unreadIndexes = useReadOnLeave(view?.journal ?? []);
  const days = useMemo(() => {
    const result: Day[] = [];
    const entries = (view?.journal ?? []).map((entry, index) => ({ ...entry, index }));
    if (order === 'newest') entries.reverse();
    for (const entry of entries) {
      const { day, time } = splitClock(entry.rounds, startHour);
      let current = result.at(-1);
      if (current?.label !== day) {
        current = { label: day, entries: [] };
        result.push(current);
      }
      // A stored entry from before the engine named speakers has no field.
      const speaker = entry.speaker ?? null;
      current.entries.push({
        key: String(entry.index),
        time,
        text: entry.text,
        speaker: speaker === '' ? null : speaker,
        unread: unreadIndexes.has(entry.index),
      });
    }
    return result;
  }, [view?.journal, order, startHour, unreadIndexes]);
  const places = useMemo(() => (view === null ? [] : reachedPlaces(view.dungeons, view.explored)), [view]);
  const firstUnreadKey = days.flatMap((day) => day.entries).find((entry) => entry.unread)?.key ?? null;
  const firstUnread = useRef<HTMLLIElement | null>(null);
  const placed = useRef(false);
  const reduceMotion = useReduceMotion();
  // With the oldest first, a new entry sits below the whole adventure introduction, so the section opens on the
  // first unread entry. It moves only when the section shows, never while the reader is in it, and leaves focus.
  useEffect(() => {
    if (placed.current || view === null) return;
    placed.current = true;
    firstUnread.current?.scrollIntoView({
      block: order === 'chronicle' ? 'start' : 'nearest',
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [view, order, reduceMotion, firstUnreadKey]);

  if (view === null) {
    return (
      <EmptyState
        icon="journal"
        size="compact"
        title="No active game"
        description="Start a game to read the party's journal."
      />
    );
  }

  const opening = (
    <header className={styles.opening}>
      <h2 className={styles.adventureName}>{view.adventure_name}</h2>
      <Prose text={view.adventure_description} variant="journal" />
      {view.town_name !== '' && (
        <>
          <h3 className={styles.townName}>{view.town_name}</h3>
          <Prose text={view.town_description} variant="journal" />
        </>
      )}
      {places.map((place) => (
        <Fragment key={place.id}>
          <h3 className={styles.townName}>{place.name}</h3>
          <Prose text={place.description} variant="journal" />
          {place.levels.map((level) => (
            <Fragment key={level.key}>
              <h4 className={styles.levelName}>{level.label}</h4>
              <Prose text={level.description} variant="journal" />
            </Fragment>
          ))}
        </Fragment>
      ))}
      <div className={styles.flourish} aria-hidden="true">
        ❦
      </div>
    </header>
  );

  return (
    <div className={styles.chronicleWrap}>
      <div className={styles.chronicleBar}>
        <p className={styles.quiet}>
          {view.journal.length === 0
            ? 'No entries yet'
            : view.journal.length === 1
              ? '1 entry'
              : `${view.journal.length} entries`}
        </p>
        <SegmentedControl
          aria-label="Order"
          size="sm"
          value={order}
          onValueChange={(value) => onOrderChange(value === 'newest' ? 'newest' : 'chronicle')}
          options={[
            { value: 'chronicle', label: 'Oldest first' },
            { value: 'newest', label: 'Newest first' },
          ]}
        />
      </div>
      <Parchment variant="plain" className={styles.parchment}>
        {order === 'chronicle' && opening}
        {days.length === 0 ? (
          <p className={styles.blank}>
            No journal entries yet. Story discoveries, quest leads, and handouts appear here as you play.
          </p>
        ) : (
          days.map((day) => (
            <section key={day.label} className={styles.day} aria-label={day.label}>
              <h3 className={styles.dayLabel}>{day.label}</h3>
              <ol className={styles.entries}>
                {day.entries.map((entry) => (
                  <li
                    key={entry.key}
                    ref={entry.key === firstUnreadKey ? firstUnread : undefined}
                    className={styles.entry}
                  >
                    {(entry.time !== '' || entry.unread) && (
                      <span className={styles.entryMeta}>
                        {entry.time !== '' && <span className={styles.entryTime}>{entry.time}</span>}
                        {entry.unread && <Badge tone="gold">New</Badge>}
                      </span>
                    )}
                    {entry.speaker !== null && <p className={styles.speaker}>From {entry.speaker}</p>}
                    <Prose text={entry.text} variant="journal" />
                  </li>
                ))}
              </ol>
            </section>
          ))
        )}
        {order === 'newest' && opening}
      </Parchment>
    </div>
  );
}
