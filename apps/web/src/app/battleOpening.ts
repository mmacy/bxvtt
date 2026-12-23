/**
 * The feed entries that opened a battle and that a board in this browser tab has played, so neither a reload nor a
 * second mount plays the monsters' first turns again.
 */
import type { GameEntry } from '@bxvtt/shared/protocol';
import { scopedStorage } from './storage';

/** Where this tab records the opening entry it played, which lasts as long as the tab. */
const storage = scopedStorage('tactical', 'session');
const PLAYED_KEY = 'openingPlayed';

function playedKey(entry: GameEntry): string {
  return `${entry.session_id}:${entry.seq}`;
}

/** The most openings the tab remembers, newest last. A tab never comes back to more battles than this. */
const PLAYED_LIMIT = 50;

/** The openings this tab has played, by game session and entry. */
function playedKeys(): string[] {
  const stored = storage.read(PLAYED_KEY);
  return Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : [];
}

/** Whether this tab has already played an entry that opened a battle. */
export function playedOpening(entry: GameEntry): boolean {
  return playedKeys().includes(playedKey(entry));
}

/** Records that this tab has played an entry that opened a battle, so a reload doesn't play it again. */
export function markOpeningPlayed(entry: GameEntry): void {
  const key = playedKey(entry);
  const keys = playedKeys().filter((played) => played !== key);
  storage.write(PLAYED_KEY, [...keys, key].slice(-PLAYED_LIMIT));
}
