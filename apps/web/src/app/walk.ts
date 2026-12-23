/**
 * A walk that this browser takes the party on, one ordinary step at a time, in a game with no referee. The table store
 * holds it, so any other command of this person ends it. The feature that has the map finds the way and sends the steps.
 */
import type { ActedFirst, FeedEntry, TableDetail, WalkStep } from '@bxvtt/shared/protocol';

/** A walk of this browser's own. */
export interface OwnWalk extends WalkStep {
  /** The squares it can end on. */
  goals: ReadonlyArray<readonly [number, number]>;
  /** What the line beside the actions says while it goes on, such as "Walking to the guardroom." */
  line: string;
}

function nameOf(table: TableDetail | null, userId: string | null): string | null {
  return table?.members.find((member) => member.user_id === userId)?.name ?? null;
}

/**
 * What the walker reads when the server ended the walk.
 *
 * @param table - The table, which has the friends' names.
 * @param userId - Who stopped it, or `null` when the server names nobody.
 */
export function walkStoppedText(table: TableDetail | null, userId: string | null): string {
  const name = nameOf(table, userId);
  return name === null ? 'The walk stopped.' : `${name} stopped the walk.`;
}

/**
 * What a person reads when a friend acted for the party before them, or `null` when the server names nobody this browser
 * knows.
 *
 * @param table - The table, which has the friends' names.
 * @param feed - The feed, which has what the friend did once it arrived.
 * @param first - Who acted, and the feed entry of what they did.
 */
export function actedFirstText(
  table: TableDetail | null,
  feed: readonly FeedEntry[],
  first: ActedFirst,
): string | null {
  const name = nameOf(table, first.user_id);
  if (name === null) return null;
  const entry = feed.find((candidate) => candidate.seq === first.seq);
  return entry?.kind === 'game' && entry.command_type === 'move_party'
    ? `${name} moved the party first.`
    : `${name} acted first.`;
}

/**
 * A new walk's ID. `crypto.randomUUID` is missing on a page that comes over plain HTTP, as from a server on the home
 * network, so the ID is made from random bytes.
 */
export function newWalkId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
