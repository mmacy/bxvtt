import './cleanup';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mark, Prose } from '../components/Prose';
import { measureClamp } from '../lib/lineBoxes';
import { matchesEveryTerm } from '../lib/match';

/** The paragraphs a Prose block draws, as text. */
function blocks(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('p')).map((p) => p.textContent);
}

function marks(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('mark')).map((mark) => mark.textContent);
}

describe('Prose text', () => {
  it('renders nothing for empty or blank text', () => {
    const { container } = render(
      <>
        <Prose text="" />
        <Prose text={'  \n \n\t'} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('starts a paragraph at each blank line and keeps a single line break', () => {
    const { container } = render(
      <Prose
        text={
          '\n Scratched into the wall:\r\n\r\nIIII IIII  IIII\nIIII I\n \t\n\n  \nThe last stroke is fresh.\n'
        }
      />,
    );
    expect(blocks(container)).toEqual([
      ' Scratched into the wall:',
      'IIII IIII  IIIIIIII I',
      'The last stroke is fresh.',
    ]);
    const tally = container.querySelectorAll('p')[1];
    expect(tally?.querySelectorAll('br')).toHaveLength(1);
    expect(tally?.firstChild?.textContent).toBe('IIII IIII  IIII');
  });

  it('sets a run of lines that start with "- " apart, keeping the hyphens', () => {
    const { container } = render(
      <Prose
        paragraphIdPrefix="notes"
        text={[
          'What every room shares:',
          '- Walls: cut rock.',
          '- Doors: heavy pine.',
          'The kobolds live in B4.',
          '',
          '- Light: none.',
          ' - Not a list line.',
          '-Nor this one.',
        ].join('\n')}
      />,
    );
    const paragraphs = Array.from(container.querySelectorAll('p'));
    expect(paragraphs.map((p) => p.id)).toEqual(['notes-0', 'notes-1', 'notes-2', 'notes-3', 'notes-4']);
    expect(paragraphs.map((p) => p.dataset.run ?? 'text')).toEqual(['text', 'dash', 'text', 'dash', 'text']);
    const run = paragraphs[1];
    const lines = Array.from(run?.children ?? []);
    expect(lines.map((line) => line.textContent)).toEqual(['- Walls: cut rock.', '- Doors: heavy pine.']);
    expect(lines.map((line) => line.firstElementChild?.textContent)).toEqual(['- ', '- ']);
    expect(paragraphs[4]?.textContent).toBe(' - Not a list line.-Nor this one.');
    expect(container.querySelector('ul, li')).toBeNull();
  });

  it('keeps the first line’s indentation, so an indented "- " there is text', () => {
    const { container } = render(<Prose text={'\n\n  - Light: none.\n- Sound: dripping.  \n\n'} />);
    const paragraphs = Array.from(container.querySelectorAll('p'));
    expect(paragraphs.map((p) => p.dataset.run ?? 'text')).toEqual(['text', 'dash']);
    expect(paragraphs.map((p) => p.textContent)).toEqual(['  - Light: none.', '- Sound: dripping.']);
  });

  it('marks each match of a search string, ignoring case and accents as the feed’s filter does', () => {
    const { container } = render(
      <Prose text={'The bell rang at the Café.\n\nNo BELL rings twice.'} highlight=" bell " />,
    );
    expect(marks(container)).toEqual(['bell', 'BELL']);
    const { container: cafe } = render(<Prose text="The Café Brûlé." highlight="cafe brule" />);
    expect(marks(cafe)).toEqual(['Café Brûlé']);
    expect(Array.from(container.querySelectorAll('p')).map((p) => p.dataset.match)).toEqual(['true', 'true']);
  });

  it('draws a mark outside Prose with the same look, and the current one apart', () => {
    const { container } = render(
      <p>
        <Mark>Ward</Mark>en and <Mark current>ward</Mark>
      </p>,
    );
    const [first, second] = Array.from(container.querySelectorAll('mark'));
    expect(first?.className).toBe(second?.className);
    expect(first).not.toHaveAttribute('data-current');
    expect(second).toHaveAttribute('data-current');
  });

  it('marks a curly apostrophe from a find term typed with a straight one', () => {
    const { container } = render(<Prose text="The Warden’s cell." highlight={["warden's"]} />);
    expect(marks(container)).toEqual(['Warden’s']);
  });

  it('marks each find term anywhere in a word, ignoring case and accents', () => {
    const { container } = render(
      <Prose
        text={'Édouard sells chalk at the Café Brûlé.\n\nNothing here.\n\n- The café is shut.'}
        highlight={['cafe', 'edou', 'halk', '']}
      />,
    );
    expect(marks(container)).toEqual(['Édou', 'halk', 'Café', 'café']);
    expect(Array.from(container.querySelectorAll('p')).map((p) => p.dataset.match ?? null)).toEqual([
      'true',
      null,
      'true',
    ]);
  });

  it('marks at least once every text that the find matches, even for a term that crosses a line', () => {
    const cases: Array<[string, string[]]> = [
      ['The red\ndoor is shut.', ['red door']],
      ['- foo bar', ['- f']],
      ['Café\n\nbrûlé', ['cafe\nbrule']],
      ['IIII  IIII', ['ii  ii']],
    ];
    for (const [text, terms] of cases) {
      expect(matchesEveryTerm(text, terms)).toBe(true);
      const { container, unmount } = render(<Prose text={text} highlight={terms} />);
      expect(container.querySelectorAll('mark').length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('counts a match that a dash line’s "- " splits as one', () => {
    const { container } = render(<Prose text={'- foo\n- foo'} highlight="- f" currentMatch={1} />);
    const all = Array.from(container.querySelectorAll('mark'));
    expect(all.map((mark) => mark.dataset.index)).toEqual(['0', '0', '1', '1']);
    expect(container.querySelectorAll('mark:not([data-continued])')).toHaveLength(2);
    expect(all.map((mark) => mark.hasAttribute('data-current'))).toEqual([false, false, true, true]);
  });

  it('joins terms that overlap into one mark', () => {
    const { container } = render(<Prose text="The saltworks." highlight={['salt', 'twork']} />);
    expect(marks(container)).toEqual(['saltwork']);
  });

  it('fills the current match, counting marks across the whole block', () => {
    const { container } = render(
      <Prose
        text={'Chalk on the wall.\n\n- Chalk on the floor, chalk on the door.'}
        highlight={['chalk']}
        currentMatch={2}
      />,
    );
    const all = Array.from(container.querySelectorAll('mark'));
    expect(all.map((mark) => mark.hasAttribute('data-current'))).toEqual([false, false, true]);
  });

  it('names its variant and voice for the styles', () => {
    const { container } = render(<Prose text="Notes." variant="dock" voice="notes" />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.variant).toBe('dock');
    expect(root.dataset.voice).toBe('notes');
  });
});

describe('measureClamp', () => {
  it('ends on the bottom edge of the nth line, counting a paragraph gap above it', () => {
    // Lines 20 px tall, glyph boxes 16 px inside them, and a 12 px gap after the second line.
    const tops = [0, 20, 52, 72, 92];
    const rects = tops.flatMap((top) => [
      { top: top + 2, bottom: top + 18 },
      { top: top + 2.5, bottom: top + 18 },
    ]);
    expect(measureClamp(rects, 0, 20, 3)).toEqual({ lineCount: 5, height: 72 });
  });

  it('shows a text whole when it is at most one line longer than the clamp', () => {
    const rects = [0, 20, 40, 60, 80].map((top) => ({ top: top + 2, bottom: top + 18 }));
    expect(measureClamp(rects, 0, 20, 4)).toEqual({ lineCount: 5, height: null });
    expect(measureClamp(rects, 0, 20, 3)).toEqual({ lineCount: 5, height: 60 });
  });

  it('takes a scale on an ancestor back out of the measure', () => {
    // The same block drawn at half size, 100 px down the screen.
    const rects = [0, 20, 52, 72, 92].map((top) => ({
      top: 100 + (top + 2) / 2,
      bottom: 100 + (top + 18) / 2,
    }));
    expect(measureClamp(rects, 100, 20, 3, 0.5)).toEqual({ lineCount: 5, height: 72 });
  });
});

/**
 * jsdom lays nothing out, so a test gives each text node of a Prose block its own line, 20 px tall, with a 12 px
 * gap between paragraphs, and fires the resize observer by hand.
 */
const LINE = 20;
const GAP = 12;
const BOOK_LINE = 30;

function lineOf(root: Element): number {
  return root instanceof HTMLElement && root.dataset.variant === 'book' ? BOOK_LINE : LINE;
}

class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  static made = 0;
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this);
    FakeResizeObserver.made += 1;
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    FakeResizeObserver.all = FakeResizeObserver.all.filter((observer) => observer !== this);
  }
  fire(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

function fakeLayout(range: Range): DOMRect[] {
  const node = range.startContainer;
  const root = node.parentElement?.closest('[data-variant]');
  if (!root) return [];
  const line = lineOf(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let top = 0;
  let paragraph: Element | null = null;
  for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
    const p = current.parentElement?.closest('p') ?? null;
    if (paragraph !== null) top += p === paragraph ? line : line + GAP;
    paragraph = p;
    if (current === node) return [new DOMRect(0, top + 2, 100, line - 4)];
  }
  return [];
}

describe('Prose clamp', () => {
  beforeEach(() => {
    FakeResizeObserver.all = [];
    FakeResizeObserver.made = 0;
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    Range.prototype.getClientRects = function (this: Range) {
      const rects = fakeLayout(this);
      return Object.assign(rects, {
        item: (index: number) => rects[index] ?? null,
      }) as unknown as DOMRectList;
    };
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const style = real(element);
      return element instanceof HTMLElement && element.dataset.variant !== undefined
        ? ({ ...style, lineHeight: `${lineOf(element)}px`, fontSize: '14px' } as CSSStyleDeclaration)
        : style;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  });

  // Six lines: two in the first paragraph, three in the second, one in the third.
  const long = 'One\nTwo\n\nThree\nFour\nFive\n\nSix';

  it('shows four lines, fades the last, and opens with "Show more"', async () => {
    const user = userEvent.setup();
    const { container } = render(<Prose text={long} clampLines={4} />);
    const block = container.querySelector<HTMLElement>('[data-variant]');
    const toggle = screen.getByRole('button', { name: 'Show more' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', block?.id);
    expect(block).toHaveAttribute('data-clamped', 'true');
    // The fourth line sits under one paragraph gap: 3 lines and a gap above it, and its own line.
    expect(block?.style.maxHeight).toBe(`${4 * LINE + GAP}px`);

    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    expect(block).not.toHaveAttribute('data-clamped');
    expect(block?.style.maxHeight).toBe('');

    await user.click(screen.getByRole('button', { name: 'Show less' }));
    expect(screen.getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('draws no clamp and no toggle for a text at most one line longer than the clamp', () => {
    const { container, rerender } = render(<Prose text={long} clampLines={6} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('[data-clamped]')).toBeNull();
    rerender(<Prose text={long} clampLines={5} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('[data-clamped]')).toBeNull();
  });

  it('counts a line of non-breaking spaces as a line', () => {
    const { container } = render(<Prose text={'One\n\u00a0\u00a0\nThree\nFour\nFive'} clampLines={3} />);
    expect(container.querySelector<HTMLElement>('[data-variant]')?.style.maxHeight).toBe(`${3 * LINE}px`);
  });

  it('measures again when the variant changes the type size', () => {
    const { container, rerender } = render(<Prose text={long} variant="dock" clampLines={4} />);
    const block = () => container.querySelector<HTMLElement>('[data-variant]');
    expect(block()?.style.maxHeight).toBe(`${4 * LINE + GAP}px`);
    rerender(<Prose text={long} variant="book" clampLines={4} />);
    expect(block()?.style.maxHeight).toBe(`${4 * BOOK_LINE + GAP}px`);
  });

  it('keeps one resize observer while the find changes', () => {
    const { rerender } = render(<Prose text={long} clampLines={4} highlight={['one']} />);
    rerender(<Prose text={long} clampLines={4} highlight={['two']} />);
    rerender(<Prose text={long} clampLines={4} highlight={['two']} />);
    expect(FakeResizeObserver.made).toBe(1);
  });

  it('measures again when the block changes size', () => {
    const { container, rerender } = render(<Prose text="One" clampLines={2} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<Prose text={long} clampLines={2} />);
    act(() => {
      for (const observer of [...FakeResizeObserver.all]) observer.fire();
    });
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument();
    expect(container.querySelector('[data-clamped]')).not.toBeNull();
  });

  it('lets the caller hold the open state', async () => {
    const user = userEvent.setup();
    const changes: boolean[] = [];
    function Remembered() {
      const [open, setOpen] = useState(true);
      return (
        <Prose
          text={long}
          clampLines={4}
          expanded={open}
          onExpandedChange={(next) => {
            changes.push(next);
            setOpen(next);
          }}
        />
      );
    }
    render(<Remembered />);
    await user.click(screen.getByRole('button', { name: 'Show less' }));
    expect(changes).toEqual([false]);
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument();
  });

  it('stays open when a controlled caller ignores the toggle', async () => {
    const user = userEvent.setup();
    const onExpandedChange = vi.fn();
    render(<Prose text={long} clampLines={4} expanded onExpandedChange={onExpandedChange} />);
    await user.click(screen.getByRole('button', { name: 'Show less' }));
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
  });
});

describe('Prose clamp before a measure', () => {
  it('clamps by line height and offers no toggle until the browser can measure the lines', () => {
    const { container } = render(<Prose text={'One\nTwo\nThree'} clampLines={2} />);
    const block = container.querySelector<HTMLElement>('[data-variant]');
    expect(block).toHaveAttribute('data-clamped', 'true');
    expect(block?.style.getPropertyValue('--prose-lines')).toBe('2');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
