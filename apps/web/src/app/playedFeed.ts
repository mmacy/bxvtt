/**
 * What happened in the game on screen, out of everything the feed keeps.
 *
 * The feed keeps every entry of the table. After someone restores a save, the entries from after the save are still in it,
 * above the line that says so, although the game on screen never had them. The story shows them all. Whatever counts or
 * names something from the feed, such as a fight's summary, reads {@link playedFeed} instead.
 */
import type { FeedEntry, SystemEntry } from '@bxvtt/shared/protocol';

/** The game entries up to one moment, as a chain from the newest to the oldest. */
interface Link {
  seq: number;
  before: Link | null;
}

const cache = new WeakMap<readonly FeedEntry[], readonly FeedEntry[]>();

function saveId(entry: SystemEntry): string | null {
  return typeof entry.params.save_id === 'string' ? entry.params.save_id : null;
}

/**
 * The entries of a feed without the game entries that the game on screen never had: those between a save and its
 * restore, and those of an earlier game at the table. A save can come from play that another restore had left, such as
 * the one that the game makes before each restore, and then that play counts again. Every other kind of entry stays.
 *
 * When the save is older than the loaded entries, so is everything the game had before it, and no loaded entry from
 * before the restore counts.
 *
 * @param feed - The feed, oldest first.
 * @returns The same array when nothing is left out, and otherwise one array for each feed array, so a component can
 *   depend on it.
 */
export function playedFeed(feed: readonly FeedEntry[]): readonly FeedEntry[] {
  const known = cache.get(feed);
  if (known !== undefined) return known;
  let head: Link | null = null;
  /** The chain after each entry that changed it, oldest first. */
  const heads: Array<{ seq: number; head: Link | null }> = [];
  const saved = new Map<string, Link | null>();
  const headAt = (seq: number): Link | null => heads.findLast((moment) => moment.seq <= seq)?.head ?? null;
  let cut = false;
  for (const entry of feed) {
    if (entry.kind === 'game') {
      head = { seq: entry.seq, before: head };
    } else if (entry.kind !== 'system') {
      continue;
    } else if (entry.code === 'save_created') {
      const id = saveId(entry);
      // The save from before a battle comes after the entry that opened the battle. An older server sent no `after_seq`.
      const after = entry.params.after_seq;
      if (id !== null) saved.set(id, typeof after === 'number' ? headAt(after) : head);
      continue;
    } else if (entry.code === 'save_restored') {
      const id = saveId(entry);
      head = id === null ? null : (saved.get(id) ?? null);
      cut = true;
    } else if (entry.code === 'game_started') {
      head = null;
      cut = true;
    } else {
      continue;
    }
    heads.push({ seq: entry.seq, head });
  }
  let played = feed;
  if (cut) {
    const kept = new Set<number>();
    for (let link = head; link !== null; link = link.before) kept.add(link.seq);
    played = feed.filter((entry) => entry.kind !== 'game' || kept.has(entry.seq));
  }
  cache.set(feed, played);
  return played;
}
