import { act, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board } from './board';
import { TacticalBoard } from './TacticalBoard';
import { hall, installCanvas, token } from './testSupport';

const observers: { disconnect: ReturnType<typeof vi.fn> }[] = [];

class SpyObserver {
  disconnect = vi.fn();
  constructor() {
    observers.push(this);
  }
  observe(): void {}
  unobserve(): void {}
}

let restore: () => void;

beforeEach(() => {
  observers.length = 0;
  vi.useFakeTimers();
  restore = installCanvas();
  vi.stubGlobal('ResizeObserver', SpyObserver);
  // jsdom has no keyboard modality, so a focused canvas says its focus came from the keyboard.
  vi.spyOn(HTMLCanvasElement.prototype, 'matches').mockReturnValue(true);
});

afterEach(() => {
  restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const field = hall();
const wren = token('wren', [2, 2], { name: 'Wren', selected: true });

function press(key: string, init: KeyboardEventInit = {}): void {
  const canvas = screen.getByRole('application');
  act(() => {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
}

describe('the board in a page', () => {
  it('names the canvas for assistive technology', () => {
    render(<TacticalBoard field={field} tokens={[wren]} />);
    const canvas = screen.getByRole('application', {
      name: /^Battle board\. The arrow keys move the cursor\./,
    });
    expect(canvas).toHaveAttribute('tabindex', '0');
    expect(canvas).toHaveAttribute('aria-roledescription', 'battle board');
  });

  it('takes the name the screen gives it', () => {
    render(<TacticalBoard field={field} tokens={[wren]} ariaLabel="Battlefield in the guard room" />);
    expect(screen.getByRole('application', { name: 'Battlefield in the guard room' })).toBeInTheDocument();
  });

  it('gives its board to a ref, and takes it back when it leaves', () => {
    const ref = createRef<Board>();
    const { unmount } = render(<TacticalBoard ref={ref} field={field} tokens={[wren]} />);
    expect(ref.current?.hasToken('wren')).toBe(true);
    unmount();
    expect(ref.current).toBeNull();
  });

  it('follows the props it is given', () => {
    const ref = createRef<Board>();
    const { rerender } = render(<TacticalBoard ref={ref} field={field} tokens={[wren]} />);
    rerender(<TacticalBoard ref={ref} field={field} tokens={[token('tomas', [3, 3])]} />);
    expect(ref.current?.hasToken('wren')).toBe(false);
    expect(ref.current?.hasToken('tomas')).toBe(true);
    rerender(<TacticalBoard ref={ref} field={field} tokens={[token('tomas', [3, 3])]} speed={0} />);
    expect(ref.current?.speed).toBe(0);
  });

  it('clears everything it started when it leaves the page', () => {
    const { unmount } = render(<TacticalBoard field={field} tokens={[wren]} />);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    press('ArrowRight');
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(observers.length).toBeGreaterThan(0);
    for (const observer of observers) expect(observer.disconnect).toHaveBeenCalled();
  });
});

describe('what the board announces', () => {
  it('says what the cursor is on after a burst of moves settles, and only the last', () => {
    render(<TacticalBoard field={field} tokens={[wren]} />);
    const live = screen.getByTestId('board-announcement');
    screen.getByRole('application').focus();
    press('ArrowRight');
    press('ArrowRight');
    press('ArrowDown');
    expect(live).toHaveTextContent('');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(live).toHaveTextContent('Floor, 1 square south and 2 east of Wren.');
  });

  it('adds what the screen says of the square', () => {
    const describeCursor = vi.fn((at: { tokenId: string | null }) =>
      at.tokenId ? 'You can choose her.' : undefined,
    );
    render(<TacticalBoard field={field} tokens={[wren]} describeCursor={describeCursor} />);
    screen.getByRole('application').focus();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('board-announcement')).toHaveTextContent(
      "Floor, Wren's square. You can choose her.",
    );
  });

  it("announces the cursor's square again when what the screen says of it changes", () => {
    const board = (extra: string, described: number) => (
      <TacticalBoard field={field} tokens={[wren]} describeCursor={() => extra} described={described} />
    );
    const { rerender } = render(board('Enter casts Sleep on Wren.', 1));
    screen.getByRole('application').focus();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    rerender(board('Enter casts Sleep.', 2));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('board-announcement')).toHaveTextContent(
      "Floor, Wren's square. Enter casts Sleep.",
    );
  });

  it('says nothing when the cursor goes away', () => {
    render(<TacticalBoard field={field} tokens={[wren]} />);
    const canvas = screen.getByRole('application');
    canvas.focus();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('board-announcement')).not.toBeEmptyDOMElement();
    act(() => canvas.blur());
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('board-announcement')).toBeEmptyDOMElement();
  });
});

describe('what the board reports', () => {
  it('reports a choice with Enter to the latest handler, so a screen can change it between renders', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<TacticalBoard field={field} tokens={[wren]} onClick={first} />);
    screen.getByRole('application').focus();
    rerender(<TacticalBoard field={field} tokens={[wren]} onClick={second} />);
    press('ArrowRight');
    press('Enter');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ cell: [3, 2], keyboard: true }));
  });

  it('reports the cursor and the cancel', () => {
    const onCursor = vi.fn();
    const onCancel = vi.fn();
    render(<TacticalBoard field={field} tokens={[wren]} onCursor={onCursor} onCancel={onCancel} />);
    screen.getByRole('application').focus();
    expect(onCursor).toHaveBeenLastCalledWith(expect.objectContaining({ cell: [2, 2], tokenId: 'wren' }));
    press('Escape');
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onCursor).toHaveBeenLastCalledWith(null);
  });
});
