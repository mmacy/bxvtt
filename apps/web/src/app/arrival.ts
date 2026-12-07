/**
 * The arrival whose texts the players are being shown, as the server states it in `GameState.arrival`. The scene
 * panel, the referee's Now tab, and the feed read it from here, because features don't import each other.
 */
import type { Arrival, GameEntry } from '@bxvtt/shared/protocol';
import { levelLabel } from '@bxvtt/shared/text';
import { useTableStore } from './table/context';

/** A place on an arrival sheet: its name as a heading, and the text the players read there. */
export interface ArrivalSheetPlace {
  name: string;
  text: string;
}

/**
 * The current arrival, or `null` when there is none. The server sets it on the command that first put a dungeon
 * or a level on the party's map, keeps it while the party stays where it arrived, and clears it when the party
 * moves on. It reads the same after a reload, a reconnect, and a late join. Every text in it comes from the player
 * view, so a player and a referee get the same value.
 */
export function useArrival(): Arrival | null {
  return useTableStore((s) => s.game?.arrival ?? null);
}

/**
 * An arrival's places with text, outermost first: the dungeon under its name ("The dungeon" when it has none), then
 * the level under its label ("Level 2" when it has none). A place whose text is empty or only whitespace is left
 * out, so an arrival with no text gives an empty list.
 */
export function arrivalPlaces(arrival: Arrival | null): ArrivalSheetPlace[] {
  if (arrival === null) return [];
  const places: ArrivalSheetPlace[] = [];
  const { dungeon, level } = arrival;
  if (dungeon !== null && dungeon.description.trim() !== '') {
    const name = dungeon.name.trim();
    places.push({ name: name === '' ? 'The dungeon' : name, text: dungeon.description });
  }
  if (level !== null && level.description.trim() !== '') {
    places.push({ name: levelLabel(level.name, level.level_number), text: level.description });
  }
  return places;
}

/**
 * The feed entry of the command whose result is the current game at `revision`, or `null` when this client doesn't
 * have it (yet). The server sends an entry before the game state it leads to, but a command's own HTTP response can
 * reach its sender first. The entry must come from the current game's session, because a restored save or a new
 * game counts its revisions again, and the feed keeps the earlier game's entries.
 */
export function useGameEntryAt(revision: number | null): GameEntry | null {
  return useTableStore((s) => {
    const session = s.game?.session_id;
    if (revision === null || session === undefined) return null;
    for (let index = s.feed.length - 1; index >= 0; index -= 1) {
      const entry = s.feed[index];
      if (entry?.kind === 'game' && entry.revision === revision && entry.session_id === session) return entry;
    }
    return null;
  });
}
