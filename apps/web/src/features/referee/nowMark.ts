/**
 * The mark on the Now tab: whether the party has moved to another place while the referee was on another tab of the
 * panel. Now never opens by itself, because the referee may be in the middle of a form on another tab.
 */
import { useState } from 'react';
import { partyHere, useTableStore, type TableState } from '@/app';

/**
 * Where the party stands, as far as Now is concerned: the town, or a keyed room, or the open ground of a level
 * outside every room. A step inside one room, or from one open square to the next, keeps the place. A new game or a
 * restored save that leaves the party where it was isn't a move. With no game it is `null`.
 */
export function nowPlace(state: TableState): string | null {
  const game = state.game;
  if (!game) return null;
  const location = game.view.location;
  if (location.kind !== 'dungeon') return location.kind;
  const area = partyHere(game.view)?.area ?? null;
  return `${location.dungeon_id ?? ''}:${location.level_number ?? ''}:${area?.id ?? ''}`;
}

/**
 * Whether Now has news: the party moved to another place while a tab other than Now was selected, and the referee
 * hasn't opened Now since. Starting or ending a game isn't a move.
 *
 * @param section - The panel's selected section.
 */
export function usePartyMoved(section: string): boolean {
  const place = useTableStore(nowPlace);
  const [seen, setSeen] = useState(place);
  const [moved, setMoved] = useState(false);
  // Both adjust during the render that sees the change, so the mark never shows a render late.
  if (seen !== place) {
    setSeen(place);
    if (seen !== null && place !== null && section !== 'now') setMoved(true);
  }
  if (section === 'now' && moved) setMoved(false);
  return moved && section !== 'now';
}
