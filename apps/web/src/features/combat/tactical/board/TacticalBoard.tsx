import { useCallback, useEffect, useId, useRef, useState, type Ref } from 'react';
import { Board } from './board';
import styles from './TacticalBoard.module.css';
import type {
  BoardBody,
  BoardClick,
  BoardCursor,
  BoardEffect,
  BoardField,
  BoardHit,
  BoardHighlights,
  BoardToken,
} from './types';

const NO_BODIES: readonly BoardBody[] = [];
const NO_EFFECTS: readonly BoardEffect[] = [];
const NO_HIGHLIGHTS: BoardHighlights = {};

/** How long a burst of cursor moves settles before a screen reader reads the last one. */
const ANNOUNCE_DELAY_MS = 250;

export interface TacticalBoardProps {
  field: BoardField;
  tokens: readonly BoardToken[];
  bodies?: readonly BoardBody[];
  effects?: readonly BoardEffect[];
  highlights?: BoardHighlights;
  /** Animation speed: 1 is normal, 0 shows each result at once, and more than 1 is slower. Defaults to 1. */
  speed?: number;
  /** The canvas's accessible name. Defaults to "Battlefield". */
  ariaLabel?: string;
  /**
   * What to add to the sentence that a screen reader hears when the keyboard cursor lands on a square, such as that
   * the selected member can move there. The board's own sentence says what is on the square. Return nothing to add
   * nothing.
   */
  describeCursor?: (cursor: BoardCursor) => string | undefined;
  /** Gives the board to a ref, or null while it isn't mounted. Its methods animate and move the camera. */
  ref?: Ref<Board>;
  className?: string;
  onHover?: (hit: BoardHit) => void;
  /** A click, a tap, or Enter on the keyboard cursor's square. */
  onClick?: (click: BoardClick) => void;
  /** The user moved the camera. */
  onCamera?: () => void;
  /** The keyboard cursor appeared or moved, or went away (`null`). */
  onCursor?: (cursor: BoardCursor | null) => void;
  /** Escape, with the keyboard cursor showing. */
  onCancel?: () => void;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

/**
 * The tactical battlefield: a canvas that draws what it's given and tells the screen what the pointer and the
 * keyboard choose. It sends no commands and decides no rules.
 *
 * Keyboard: Tab to the board shows a cursor on the selected member's square. The arrow keys move the cursor one
 * square, and it can step onto the square just past an exit. Enter chooses the cursor's square through `onClick`
 * with `keyboard` set, and Escape takes the cursor away through `onCancel`. Shift and the arrow keys move the view.
 * Plus and minus zoom, and zero shows the whole battlefield. Each cursor move is announced in a polite live region.
 */
export function TacticalBoard(props: TacticalBoardProps) {
  const { field, tokens, ref } = props;
  const bodies = props.bodies ?? NO_BODIES;
  const effects = props.effects ?? NO_EFFECTS;
  const highlights = props.highlights ?? NO_HIGHLIGHTS;
  const helpId = useId();
  const [board, setBoard] = useState<Board | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const latest = useRef(props);

  useEffect(() => {
    latest.current = props;
  });

  // The canvas and its board come and go together, and the board stops its timers and listeners when it goes.
  const attach = useCallback((canvas: HTMLCanvasElement) => {
    const created = new Board(canvas);
    setBoard(created);
    return () => {
      created.destroy();
      setBoard(null);
    };
  }, []);

  useEffect(() => {
    if (!board) return;
    assignRef(ref, board);
    return () => assignRef(ref, null);
  }, [ref, board]);

  // The announcement of a burst of cursor moves settles before it's read.
  useEffect(() => {
    if (!board) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const announceSoon = (text: string): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setAnnouncement(text), text ? ANNOUNCE_DELAY_MS : 0);
    };
    board.setHandlers({
      onHover: (hit) => latest.current.onHover?.(hit),
      onClick: (click) => latest.current.onClick?.(click),
      onCamera: () => latest.current.onCamera?.(),
      onCancel: () => latest.current.onCancel?.(),
      onCursor: (cursor) => {
        const extra = cursor ? latest.current.describeCursor?.(cursor) : undefined;
        announceSoon(cursor ? [cursor.text, extra].filter(Boolean).join(' ') : '');
        latest.current.onCursor?.(cursor);
      },
    });
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [board]);

  useEffect(() => {
    board?.setSpeed(props.speed ?? 1);
  }, [board, props.speed]);
  useEffect(() => board?.setField(field), [board, field]);
  useEffect(() => board?.setTokens(tokens), [board, tokens]);
  useEffect(() => board?.setBodies(bodies), [board, bodies]);
  useEffect(() => board?.setEffects(effects), [board, effects]);
  useEffect(() => board?.setHighlights(highlights), [board, highlights]);

  return (
    <div className={[styles.root, props.className].filter(Boolean).join(' ')}>
      <canvas
        ref={attach}
        className={styles.canvas}
        tabIndex={0}
        role="application"
        aria-roledescription="battlefield"
        aria-label={props.ariaLabel ?? 'Battlefield'}
        aria-describedby={helpId}
      />
      <div id={helpId} className={styles.hidden}>
        Arrow keys move the cursor one square. Enter chooses the square, and Escape takes the cursor away.
        Shift and the arrow keys move the view. Plus and minus zoom, and zero shows the whole battlefield.
      </div>
      <div aria-live="polite" className={styles.hidden} data-testid="board-announcement">
        {announcement}
      </div>
    </div>
  );
}
