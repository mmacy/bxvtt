/**
 * The board's camera commands that a button and a key share: centre on the selected member, and follow the fight.
 * They read the board and the selection from the shared state, so they work from anywhere on the play screen.
 */
import { useTacticalUi } from './state';

/** Shows the selected member, or the whole party when none is selected, with room around them. */
export function centreOnSelected(): void {
  const { board, selected } = useTacticalUi.getState();
  if (!board) return;
  const tokens = [...board.tokens.values()];
  const mine = selected === null ? undefined : board.tokens.get(selected);
  const squares = mine
    ? [mine.square]
    : tokens.filter((token) => token.side === 'party').map((token) => token.square);
  board.frameOn(squares, mine ? 3 : 2);
  useTacticalUi.getState().setFollow(false);
  board.follow = false;
}

/** Shows the whole party in the middle of the board with room around it, as the battle's summary opens over it. */
export function centreOnParty(): void {
  const { board } = useTacticalUi.getState();
  if (!board) return;
  const squares = [...board.tokens.values()]
    .filter((token) => token.side === 'party')
    .map((token) => token.square);
  if (squares.length === 0) return;
  board.frameOn(squares, 2);
  useTacticalUi.getState().setFollow(false);
  board.follow = false;
}

/** Turns following on or off. A board that follows keeps the creatures it was last framed on in view. */
export function toggleFollow(): void {
  const { board, follow } = useTacticalUi.getState();
  const next = !follow;
  useTacticalUi.getState().setFollow(next);
  if (board) board.follow = next;
}
