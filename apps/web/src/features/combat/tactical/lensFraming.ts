/**
 * Frames the figures when a referee turns the lens on. The lens shows the whole battlefield, which is far larger than
 * what the party has seen, so the board shows the figures with room around them instead of the whole of it. When
 * the lens turns off, the board shows the whole of the party's battlefield again.
 */
import { useEffect, useRef } from 'react';
import type { BoardToken } from './board';
import { useTacticalUi } from './state';

/**
 * @param lens - Whether the board shows the referee's lens.
 * @param tokens - The figures on the board, unseen ones included.
 */
export function useLensFraming(lens: boolean, tokens: readonly BoardToken[]): void {
  const board = useTacticalUi((s) => s.board);
  const was = useRef(false);
  useEffect(() => {
    if (board === null || lens === was.current) return;
    was.current = lens;
    if (lens) board.frameOn(tokens.map((token) => token.square));
    else board.fit();
  }, [board, lens, tokens]);
}
