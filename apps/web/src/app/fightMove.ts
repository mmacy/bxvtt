/**
 * A fight that moves from the range track to the grid. bxapi puts a round by range and the move in one command, so one
 * feed entry has the last round, then the battlefield, and then what happens on it. The range board plays the round up to
 * the battlefield, and the grid's board opens once that has played.
 */
import type { FeedEntry, GameEntry, GameState } from '@bxvtt/shared/protocol';

/** The place of the event that opens the battlefield, in an entry that moves a fight to the grid, or `null`. */
export function moveToGrid(entry: Pick<GameEntry, 'events' | 'mode_change'>): number | null {
  if (entry.mode_change?.from !== 'battle' || entry.mode_change.to !== 'tactical') return null;
  const place = entry.events.findIndex((event) => event.event_type === 'battlefield_set');
  return place === -1 ? null : place;
}

/** Whether an entry that moves a fight to the grid has a round by range to play before the move. */
function hasRangeRound(entry: GameEntry): boolean {
  const place = moveToGrid(entry);
  return place !== null && entry.events.slice(0, place).some((event) => event.event_type === 'battle_round');
}

/** The game as this browser had it before its mode last changed. */
export interface ModeLeft {
  mode: string;
  session_id: string;
  revision: number;
}

/**
 * Whether the range board stays on screen while the game's fight is on the grid:
 *
 * - `play`: the entry of the game's revision has a last round by range to play.
 * - `wait`: the entry hasn't arrived, and it can have one.
 * - `none`: the grid's board shows. This is also the answer when this browser didn't have the game from just before the
 *   move, as after a reload, a restored save, or a lost connection, so nothing old plays.
 *
 * @param state - The table store's state.
 */
export function moveHold(state: {
  game: GameState | null;
  modeLeft: ModeLeft | null;
  feed: readonly FeedEntry[];
}): 'none' | 'wait' | 'play' {
  const { game, modeLeft } = state;
  if (game?.mode !== 'tactical' || modeLeft?.mode !== 'battle') return 'none';
  if (modeLeft.session_id !== game.session_id || modeLeft.revision !== game.revision - 1) return 'none';
  const entry = state.feed.findLast(
    (each): each is GameEntry =>
      each.kind === 'game' && each.session_id === game.session_id && each.revision === game.revision,
  );
  if (entry === undefined) return 'wait';
  return hasRangeRound(entry) ? 'play' : 'none';
}
