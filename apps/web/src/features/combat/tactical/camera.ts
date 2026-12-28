/**
 * The board's camera commands that a button and a key share, and the turns that the camera follows. They read the board
 * and the selection from the shared state, so they work from anywhere on the play screen.
 */
import type { TacticalView } from '@bxvtt/shared/bxapi';
import { useEffect, useRef } from 'react';
import { usePreferences } from '@/app';
import { useTacticalUi } from './state';

/** The squares around a member the person commands as their turn starts, which shows the ground they can cross. */
const OWN_TURN_MARGIN = 4;
/** The squares around anyone else whose turn starts, and around a figure that walks or is attacked. */
export const FIGHT_MARGIN = 2;

/** How many squares to keep around the combatant whose turn starts. */
export function turnMargin(id: string, mine: readonly string[]): number {
  return mine.includes(id) ? OWN_TURN_MARGIN : FIGHT_MARGIN;
}

/** The squares of the party's figures on the board. */
function partySquares() {
  return [...(useTacticalUi.getState().board?.tokens.values() ?? [])]
    .filter((token) => token.side === 'party')
    .map((token) => token.square);
}

/** Puts the selected member in the middle of the close view, or shows the whole party when none is selected. */
export function centreOnSelected(): void {
  const { board, selected } = useTacticalUi.getState();
  const mine = selected === null ? undefined : board?.tokens.get(selected);
  if (mine) board?.centreOn(mine.square);
  else board?.frameOn(partySquares(), 2);
}

/** Shows the whole party in the middle of the board with room around it, as the battle's summary opens over it. */
export function centreOnParty(): void {
  useTacticalUi.getState().board?.frameOn(partySquares(), 2);
}

/** Turns following the fight on or off, for this browser. */
export function toggleFollow(): void {
  const { followFight, set } = usePreferences.getState();
  set('followFight', !followFight);
}

/**
 * Tells the board whose turn it is in the settled scene. The playback tells it about each turn that plays, so this is for
 * a turn that starts with nothing to play, and for a browser that opens in the middle of a battle.
 *
 * @param view - The view of the scene on the board.
 * @param settled - Whether the scene is the settled one with nothing playing.
 * @param wilderness - Whether the party fights on a hex.
 * @param mine - The members the person commands.
 */
export function useTurnCamera(
  view: TacticalView,
  settled: boolean,
  mine: readonly string[],
  wilderness = false,
): void {
  const board = useTacticalUi((s) => s.board);
  const selected = useTacticalUi((s) => s.selected);
  /** The round and the acting members of the last settled scene that this board showed. */
  const last = useRef<{ board: typeof board; round: number; acting: readonly string[] } | null>(null);
  useEffect(() => {
    if (board === null || !settled) return;
    const before = last.current?.board === board ? last.current : null;
    const { acting, round } = view;
    let next: string | undefined;
    if (before === null && acting.length === 0 && wilderness) {
      board.showField(partySquares());
    } else if (before === null && round > 0) {
      // The selection comes a moment after the board. Between rounds it is what a board that has just opened shows.
      if (selected === null) return;
      next = acting.length === 0 || acting.includes(selected) ? selected : acting[0];
    } else {
      const started = acting.filter((id) => before?.round !== round || !before.acting.includes(id));
      next = started.find((id) => id === selected) ?? started.find((id) => mine.includes(id)) ?? started[0];
    }
    last.current = { board, round, acting };
    if (next !== undefined) board.startTurn(next, turnMargin(next, mine), before !== null || round === 0);
    if (!view.round_open) board.startTurn(null);
  }, [board, settled, view, mine, selected, wilderness]);
}
