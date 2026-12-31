import type { FeedEntry } from '@bxvtt/shared/protocol';
import type { LooseEvent, RecordedEvent } from '@bxvtt/shared/text';

/** The events whose words need a fact that only the story's entry has. */
const NEEDS_RECORD: ReadonlySet<string> = new Set([
  'battlefield_set',
  'hex_entered',
  'member_removed',
  'member_added',
  'quest_completed',
]);

/** An event as text that doesn't depend on the order of its fields. */
function signature(value: unknown): string {
  return JSON.stringify(value, (_, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  );
}

/**
 * Finds the story's entry for each event of the log. The log has only the engine's events, and the story's entry also
 * records what a character's leaving meant, what kind of member came back, which town the party reached, and whether a
 * fight moved to the battlefield.
 *
 * Both lists run from oldest to newest and end at the newest, so the search goes backward: each entry takes the last
 * run of the log that has the same events and that no later entry took. After a restored save the log has the save's
 * events, and the story still has the entries of the game it replaced. An entry of an earlier game counts only when its
 * events come right before those already found, so what happened after the save tells nothing about the log.
 *
 * @param events - The log's events, up to the newest.
 * @param feed - The story's entries, up to the newest.
 * @param sessionId - The game being played.
 * @returns One record for each event, `undefined` for an event with no entry in `feed`.
 */
export function recordedEvents(
  events: readonly LooseEvent[],
  feed: readonly FeedEntry[],
  sessionId: string | null,
): Array<RecordedEvent | undefined> {
  const found: Array<RecordedEvent | undefined> = events.map(() => undefined);
  const log = events.map(signature);
  let end = log.length;
  for (const entry of [...feed].reverse()) {
    if (entry.kind !== 'game' || entry.events.length === 0) continue;
    const told = entry.events.map(signature);
    const last = end - told.length;
    const first = entry.session_id === sessionId ? 0 : Math.max(0, last);
    for (let start = last; start >= first; start -= 1) {
      if (!told.every((event, i) => log[start + i] === event)) continue;
      const record: RecordedEvent = {
        command: entry.seq,
        ...(entry.victory_pending === undefined ? {} : { victoryPending: entry.victory_pending }),
        ...(entry.waits_in_town === undefined ? {} : { waitsInTown: entry.waits_in_town }),
        ...(entry.returned_from_kind === undefined ? {} : { returnedFromKind: entry.returned_from_kind }),
        ...(entry.names?.towns === undefined ? {} : { hexTowns: entry.names.towns }),
        ...(entry.names?.town === undefined ? {} : { townName: entry.names.town }),
        ...(entry.mode_change === undefined ? {} : { modeChange: entry.mode_change }),
      };
      found.fill(record, start, start + told.length);
      end = start;
      break;
    }
  }
  return found;
}

/** Whether older entries of the story could still say something about the log: an event has none, nor has any before it. */
export function needsOlderEntries(
  events: readonly LooseEvent[],
  found: ReadonlyArray<RecordedEvent | undefined>,
): boolean {
  const oldest = found.findIndex((record) => record !== undefined);
  return events.some(
    (event, i) =>
      NEEDS_RECORD.has(event.event_type) && found[i] === undefined && (oldest === -1 || i < oldest),
  );
}
