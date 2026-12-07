import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { cx } from '../lib/cx';
import { useControllableState } from '../lib/hooks';
import { measureClamp, textLineRects, type ClampMeasure } from '../lib/lineBoxes';
import { findQuery, findTerms, foldText, type FoldedText, type TextMatch } from '../lib/match';
import { Button } from './Button';
import styles from './Prose.module.css';

export type ProseVariant = 'card' | 'feed' | 'journal' | 'dock' | 'book' | 'inherit';
export type ProseVoice = 'read-aloud' | 'notes';

export interface ProseProps {
  /** The author's text. Empty or whitespace-only text renders nothing. */
  text: string;
  /** The type scale. Defaults to 'card'. */
  variant?: ProseVariant;
  /** 'read-aloud' (default) for text the players receive; 'notes' for text only the referee reads. */
  voice?: ProseVoice;
  /**
   * A string marks each case-insensitive match of the whole string (the feed's search). An array marks each term
   * separately, matched anywhere in a word, ignoring case and accents (the adventure module's and the Key's find).
   */
  highlight?: string | readonly string[];
  /** The index of the current match among every mark this block draws. */
  currentMatch?: number;
  /** Gives paragraph n the id `${paragraphIdPrefix}-${n}`. */
  paragraphIdPrefix?: string;
  /** Clamps the whole block, across paragraphs, to this many lines, with a toggle under it. */
  clampLines?: number;
  /** Whether a clamped block is open. Controlled when set: the caller remembers it. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  className?: string;
}

/**
 * A run of characters in a line, marked when `mark` is the index of the match it belongs to. `continued` is true
 * for the second piece of a match that a dash line's "- " splits in two.
 */
interface Piece {
  text: string;
  mark: number | null;
  continued: boolean;
}

/** One line of a block. A line in a dash run keeps its "- " apart, so a wrapped line can hang under its text. */
interface Line {
  dash: Piece[] | null;
  pieces: Piece[];
}

interface Block {
  kind: 'text' | 'dash';
  lines: Line[];
  matched: boolean;
}

const DASH = '- ';

/**
 * Splits an author's text into blocks: paragraphs on blank lines, and inside a paragraph, each run of lines that
 * start with "- " apart from the lines around it.
 */
function parseBlocks(text: string): Array<{ kind: 'text' | 'dash'; lines: string[] }> {
  // Leading blank lines and trailing whitespace go, but the first line keeps its indentation, so "  - " there is
  // text, as it is on every other line.
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();
  if (normalized.trim() === '') return [];
  const blocks: Array<{ kind: 'text' | 'dash'; lines: string[] }> = [];
  for (const paragraph of normalized.split(/\n(?:[ \t]*\n)+/)) {
    // A paragraph always starts a new block, even when the block before it is of the same kind.
    const first = blocks.length;
    for (const line of paragraph.split('\n')) {
      const kind = line.startsWith(DASH) ? 'dash' : 'text';
      const last = blocks.length > first ? blocks.at(-1) : undefined;
      if (last?.kind === kind) last.lines.push(line);
      else blocks.push({ kind, lines: [line] });
    }
  }
  return blocks;
}

/** Cuts a line into pieces at the edges of its matches. */
function cut(line: string, from: number, to: number, matches: readonly TextMatch[], first: number): Piece[] {
  const pieces: Piece[] = [];
  let at = from;
  matches.forEach((match, index) => {
    const start = Math.max(match.start, from);
    const end = Math.min(match.end, to);
    if (end <= start) return;
    if (start > at) pieces.push({ text: line.slice(at, start), mark: null, continued: false });
    pieces.push({ text: line.slice(start, end), mark: first + index, continued: match.start < from });
    at = end;
  });
  if (at < to) pieces.push({ text: line.slice(at, to), mark: null, continued: false });
  return pieces;
}

/** A parsed block with each line folded once for matching, so a find that changes on each keystroke folds nothing. */
interface PreparedBlock {
  kind: 'text' | 'dash';
  lines: FoldedText[];
}

function prepareBlocks(text: string): PreparedBlock[] {
  return parseBlocks(text).map((block) => ({ kind: block.kind, lines: block.lines.map(foldText) }));
}

function buildBlocks(
  prepared: readonly PreparedBlock[],
  highlight: string | readonly string[] | undefined,
): Block[] {
  let count = 0;
  return prepared.map((block) => {
    let matched = false;
    const lines = block.lines.map((folded) => {
      const line = folded.text;
      const matches =
        highlight === undefined
          ? []
          : typeof highlight === 'string'
            ? findQuery(folded, highlight)
            : findTerms(folded, highlight);
      const first = count;
      count += matches.length;
      if (matches.length > 0) matched = true;
      if (block.kind === 'dash') {
        return {
          dash: cut(line, 0, DASH.length, matches, first),
          pieces: cut(line, DASH.length, line.length, matches, first),
        };
      }
      return { dash: null, pieces: cut(line, 0, line.length, matches, first) };
    });
    return { kind: block.kind, lines, matched };
  });
}

/**
 * The pieces of a line, with each match in a `mark`. Every mark has `data-index`, the match's index among all the
 * block's matches. A match that a dash line's "- " splits is drawn as two marks with the same index, and the second
 * has `data-continued`, so a caller counts matches as `mark:not([data-continued])`.
 */
function Pieces({ pieces, currentMatch }: { pieces: readonly Piece[]; currentMatch: number | undefined }) {
  return pieces.map((piece, index) =>
    piece.mark === null ? (
      piece.text
    ) : (
      <mark
        key={index}
        data-index={piece.mark}
        data-continued={piece.continued ? '' : undefined}
        data-current={piece.mark === currentMatch ? '' : undefined}
      >
        {piece.text}
      </mark>
    ),
  );
}

export interface MarkProps {
  children: ReactNode;
  /** Whether this is the current match, which the reader moves between. */
  current?: boolean;
}

/**
 * A find's match in a line of the interface outside `Prose`, such as a room's name, in the look `Prose` gives its own
 * marks.
 */
export function Mark({ children, current = false }: MarkProps) {
  return (
    <mark className={styles.mark} data-current={current ? '' : undefined}>
      {children}
    </mark>
  );
}

/** Measures a block's lines, or returns null where the browser can't lay it out, as in a test. */
function measureElement(element: HTMLElement, lines: number): ClampMeasure | null {
  const rects = textLineRects(element);
  if (rects === null) return null;
  const style = getComputedStyle(element);
  const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2 || 0;
  // The rectangles are on screen, after any transform on an ancestor, such as a dialog's scale-in or a note's turn.
  // The ratio of the drawn height to the laid-out height takes the transform back out.
  const box = element.getBoundingClientRect();
  const scale = element.offsetHeight > 0 && box.height > 0 ? box.height / element.offsetHeight : 1;
  return measureClamp(rects, box.top, lineHeight, lines, scale);
}

/** Keeps the previous measure when a new one says the same, so a resize that changes nothing doesn't render. */
function settle(previous: ClampMeasure | null, next: ClampMeasure | null): ClampMeasure | null {
  if (next === null || previous === null) return next ?? previous;
  const sameHeight =
    previous.height === next.height ||
    (previous.height !== null && next.height !== null && Math.abs(previous.height - next.height) < 0.5);
  return previous.lineCount === next.lineCount && sameHeight ? previous : next;
}

/**
 * Measures how many lines a block has and where its clamp ends: before the first paint, again whenever the block
 * changes size or an animation or transition around it ends, and once the web fonts have loaded, because a font
 * that loads late moves the line breaks. `content` and `look` are what change the layout without a resize.
 */
function useClampMeasure(
  ref: RefObject<HTMLElement | null>,
  lines: number | undefined,
  content: unknown,
  look: string,
): ClampMeasure | null {
  const [measure, setMeasure] = useState<ClampMeasure | null>(null);
  const mounted = content !== null;

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || lines === undefined) return;
    const next = measureElement(element, lines);
    setMeasure((previous) => settle(previous, next));
  }, [ref, lines, content, look]);

  useEffect(() => {
    const element = ref.current;
    if (!mounted || element === null || lines === undefined) return;
    let live = true;
    const update = () => {
      if (live) setMeasure((previous) => settle(previous, measureElement(element, lines)));
    };
    const afterMotion = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(element)) update();
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);
    document.addEventListener('animationend', afterMotion, true);
    document.addEventListener('transitionend', afterMotion, true);
    if ('fonts' in document) void document.fonts.ready.then(update);
    return () => {
      live = false;
      observer?.disconnect();
      document.removeEventListener('animationend', afterMotion, true);
      document.removeEventListener('transitionend', afterMotion, true);
    };
  }, [ref, lines, mounted]);

  return lines === undefined ? null : measure;
}

/**
 * The author's text: room, level, dungeon, and town descriptions, journal entries, and notes. A blank line starts a
 * paragraph, a single line break stays, and a run of lines that start with "- " is set off by a gap, with each
 * line's text hanging past its hyphen. With `clampLines`, a longer text shows that many lines, fades the last of
 * them, and offers "Show more".
 */
export function Prose({
  text,
  variant = 'card',
  voice = 'read-aloud',
  highlight,
  currentMatch,
  paragraphIdPrefix,
  clampLines,
  expanded: expandedProp,
  onExpandedChange,
  className,
}: ProseProps) {
  const prepared = useMemo(() => prepareBlocks(text), [text]);
  const blocks = useMemo(() => buildBlocks(prepared, highlight), [prepared, highlight]);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useControllableState(expandedProp, false, onExpandedChange);
  const measure = useClampMeasure(ref, clampLines, blocks.length > 0 ? blocks : null, `${variant} ${voice}`);

  if (blocks.length === 0) return null;

  const clamps = clampLines !== undefined;
  // Until the first measure the block is clamped by line height alone. Once measured, only a text at least two lines
  // longer than the clamp is clamped: hiding one line under a toggle taller than a line would show less.
  const longer = measure === null || measure.height !== null;
  const closed = clamps && !expanded && longer;
  const style: CSSProperties | undefined = closed
    ? ({
        '--prose-lines': clampLines,
        maxHeight: measure?.height == null ? undefined : `${measure.height}px`,
      } as CSSProperties)
    : undefined;

  const body = (
    <div
      ref={ref}
      id={clamps ? id : undefined}
      className={cx(styles.prose, !clamps && className)}
      data-variant={variant}
      data-voice={voice}
      data-clamped={closed ? 'true' : undefined}
      style={style}
    >
      {blocks.map((block, index) => {
        const children: ReactNode[] = [];
        block.lines.forEach((line, lineIndex) => {
          if (line.dash !== null) {
            children.push(
              <span key={lineIndex} className={styles.line}>
                <span className={styles.dash}>
                  <Pieces pieces={line.dash} currentMatch={currentMatch} />
                </span>
                <Pieces pieces={line.pieces} currentMatch={currentMatch} />
              </span>,
            );
          } else {
            if (lineIndex > 0) children.push(<br key={`br-${lineIndex}`} />);
            children.push(<Pieces key={lineIndex} pieces={line.pieces} currentMatch={currentMatch} />);
          }
        });
        return (
          <p
            key={index}
            id={paragraphIdPrefix === undefined ? undefined : `${paragraphIdPrefix}-${index}`}
            data-run={block.kind === 'dash' ? 'dash' : undefined}
            data-match={block.matched ? 'true' : undefined}
          >
            {children}
          </p>
        );
      })}
    </div>
  );

  if (!clamps) return body;

  return (
    <div className={cx(styles.clamp, className)}>
      {body}
      {measure !== null && measure.height !== null && (
        <Button
          variant="ghost"
          size="sm"
          icon={expanded ? 'chevron-up' : 'chevron-down'}
          className={styles.toggle}
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </Button>
      )}
    </div>
  );
}
