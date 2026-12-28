import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Board } from './board';
import styles from './TacticalBoard.module.css';
import type {
  BoardBody,
  BoardClick,
  BoardContext,
  BoardCursor,
  BoardEffect,
  BoardField,
  BoardHit,
  BoardHighlights,
  BoardToken,
  Square,
} from './types';

const NO_BODIES: readonly BoardBody[] = [];
const NO_EFFECTS: readonly BoardEffect[] = [];
const NO_HIGHLIGHTS: BoardHighlights = {};

const FIELD_LABEL =
  'Battlefield. The arrow keys move the cursor. Enter can move or attack at the cursor. Shift+F10 shows the choices there. Shift with an arrow key pans.';
const DEFAULT_LABEL =
  'Battle board. The arrow keys move the cursor. Enter moves or attacks at the cursor. Shift+F10 shows every choice there. Shift with an arrow key pans.';

/** How long a burst of cursor moves settles before a screen reader reads the last one. */
const ANNOUNCE_DELAY_MS = 250;

/**
 * The props are the settled state: where everything stands once the events so far have played. The methods of the
 * board that `ref` gives (`addToken`, `patchToken`, `remove`, `addBody`, and `walk`) are for playback, which shows an
 * event on the way to that state. The screen keeps the figures from before the event in `tokens` until playback
 * has finished, then passes the settled ones, so a prop change never races an animation.
 */
export interface TacticalBoardProps {
  /** The battlefield. The camera shows all of the first one until the screen frames something or the user moves it. */
  field: BoardField;
  tokens: readonly BoardToken[];
  bodies?: readonly BoardBody[];
  effects?: readonly BoardEffect[];
  highlights?: BoardHighlights;
  /** Animation speed: 1 is normal, 0 shows each result at once, and more than 1 is slower. Defaults to 1. */
  speed?: number;
  /** The turn that the board takes orders for. A press or a long press during which it changes does nothing. */
  turn?: string;
  /** The width at the canvas's right edge that the screen covers, in CSS pixels. The view fits beside it. Defaults to 0. */
  covered?: number;
  /** The height at the canvas's bottom that the screen covers for a while, in CSS pixels. Defaults to 0. */
  coveredBottom?: number;
  /** Whether the camera follows the fight. Defaults to false. */
  follow?: boolean;
  /** Whether to hold the view still, because a pick is open. Defaults to false. */
  still?: boolean;
  /** The canvas's accessible name. Defaults to the instructions for the keys of the battle screen. */
  ariaLabel?: string;
  /**
   * What to add to the sentence that a screen reader hears when the keyboard cursor lands on a square, such as what
   * Enter does there. The board's own sentence says what is on the square and where it is from the selected member.
   * Return nothing to add nothing.
   */
  describeCursor?: (cursor: BoardCursor) => string | undefined;
  /**
   * Something that {@link TacticalBoardProps.describeCursor} reads and that can change while the cursor stays, such as
   * whose turn it describes or a preview. When it or the selected figure changes, the cursor's square is announced again if the screen now says something else of it.
   */
  described?: unknown;
  /** Gives the board to a ref, or null while it isn't mounted. Its methods animate and move the camera. */
  ref?: Ref<Board>;
  className?: string;
  onHover?: (hit: BoardHit) => void;
  /** A click, a tap, or Enter on the keyboard cursor's square. */
  onClick?: (click: BoardClick) => void;
  /** The camera began to show the whole battlefield, or stopped. */
  onCamera?: (whole: boolean) => void;
  /** The keyboard cursor appeared or moved, or went away (`null`). */
  onCursor?: (cursor: BoardCursor | null) => void;
  /** Escape, with the keyboard cursor showing. */
  onCancel?: () => void;
  /** Whether Escape belongs to the screen now, as {@link BoardHandlers.leavesEscape} says. */
  leavesEscape?: () => boolean;
  /** A right-click, a long press, or Shift+F10 on the keyboard cursor's square. */
  onContext?: (context: BoardContext) => void;
  /** Space on the keyboard cursor's square. Return true when the screen used it. */
  onChoose?: (cursor: BoardCursor) => boolean;
  /** Enter while no keyboard cursor shows. Return true when the screen used it. */
  onEnter?: () => boolean;
  /**
   * Where the keyboard cursor appears when the board takes focus or an arrow key brings it back. Return `undefined` to
   * start on the selected member, and `null` to show no cursor until an arrow key asks for one.
   */
  cursorStart?: () => Square | null | undefined;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

/**
 * The tactical battlefield: a canvas that draws what it's given and tells the screen what the pointer and the
 * keyboard choose. It sends no commands and decides no rules.
 *
 * Keyboard: Tab to the board shows a cursor on the selected member's square, or where `cursorStart` says. The arrow
 * keys move the cursor one square, and it can step onto the square just past an exit. Enter chooses the cursor's square through `onClick`
 * with `keyboard` set, and Escape takes the cursor away through `onCancel`. Shift and the arrow keys move the view.
 * Plus and minus zoom, and zero shows the whole battlefield. Each cursor move is announced in a polite live region.
 */
export function TacticalBoard(props: TacticalBoardProps) {
  const { field, tokens, ref } = props;
  const bodies = props.bodies ?? NO_BODIES;
  const effects = props.effects ?? NO_EFFECTS;
  const highlights = props.highlights ?? NO_HIGHLIGHTS;
  const [board, setBoard] = useState<Board | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const latest = useRef(props);
  /** Announces the cursor's square again when the screen says something else of it. */
  const sayAgain = useRef<(() => void) | null>(null);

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
    let said = '';
    const announceSoon = (text: string): void => {
      if (timer) clearTimeout(timer);
      said = text;
      timer = setTimeout(() => setAnnouncement(text), text ? ANNOUNCE_DELAY_MS : 0);
    };
    const sentence = (cursor: BoardCursor | null): string =>
      cursor ? [cursor.text, latest.current.describeCursor?.(cursor)].filter(Boolean).join(' ') : '';
    board.setHandlers({
      onHover: (hit) => latest.current.onHover?.(hit),
      onClick: (click) => latest.current.onClick?.(click),
      onCamera: (whole) => latest.current.onCamera?.(whole),
      onCancel: () => latest.current.onCancel?.(),
      leavesEscape: () => latest.current.leavesEscape?.() ?? false,
      onContext: (context) => latest.current.onContext?.(context),
      onChoose: (cursor) => latest.current.onChoose?.(cursor) ?? false,
      onEnter: () => latest.current.onEnter?.() ?? false,
      cursorStart: () => latest.current.cursorStart?.(),
      onCursor: (cursor) => {
        announceSoon(sentence(cursor));
        latest.current.onCursor?.(cursor);
      },
    });
    sayAgain.current = () => {
      const now = sentence(board.cursorPlace);
      if (now !== '' && now !== said) announceSoon(now);
    };
    return () => {
      sayAgain.current = null;
      if (timer) clearTimeout(timer);
    };
  }, [board]);

  useLayoutEffect(() => board?.setTurn(props.turn ?? ''), [board, props.turn]);
  useEffect(() => {
    board?.setSpeed(props.speed ?? 1);
  }, [board, props.speed]);
  useEffect(
    () => board?.setCovered(props.covered ?? 0, props.coveredBottom ?? 0),
    [board, props.covered, props.coveredBottom],
  );
  useEffect(() => board?.setField(field), [board, field]);
  useEffect(() => board?.setTokens(tokens), [board, tokens]);
  useEffect(() => board?.setBodies(bodies), [board, bodies]);
  useEffect(() => board?.setEffects(effects), [board, effects]);
  // The board's own sentence says where the square is from the selected figure, so this follows the figures.
  const selected = tokens.find((token) => token.selected)?.id;
  useEffect(() => {
    if (props.described != null) sayAgain.current?.();
  }, [props.described, selected]);
  useEffect(() => board?.setHighlights(highlights), [board, highlights]);
  useEffect(() => board?.setStill(props.still ?? false), [board, props.still]);
  useEffect(() => board?.setFollow(props.follow ?? false), [board, props.follow]);

  return (
    <div className={[styles.root, props.className].filter(Boolean).join(' ')}>
      <canvas
        ref={attach}
        className={styles.canvas}
        tabIndex={0}
        role="application"
        aria-roledescription={field.wilderness ? 'battlefield' : 'battle board'}
        aria-label={props.ariaLabel ?? (field.wilderness ? FIELD_LABEL : DEFAULT_LABEL)}
      />
      <div aria-live="polite" className={styles.hidden} data-testid="board-announcement">
        {announcement}
      </div>
    </div>
  );
}
