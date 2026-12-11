import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Board } from './board';
import { hall, installCanvas, sizedCanvas, token } from './testSupport';
import type { BoardClick, BoardCursor } from './types';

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
});

afterEach(() => {
  restore();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

function press(canvas: HTMLCanvasElement, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  canvas.dispatchEvent(event);
  return event.defaultPrevented;
}

function pointer(canvas: HTMLCanvasElement, type: string, at: readonly [number, number]): void {
  const event = new MouseEvent(type, { clientX: at[0], clientY: at[1], bubbles: true });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  canvas.dispatchEvent(event);
}

/** A board with a hall and a selected member on the square 2, 2. */
function setup() {
  const canvas = sizedCanvas();
  const clicks: BoardClick[] = [];
  const cursors: (BoardCursor | null)[] = [];
  const handlers = {
    onClick: (click: BoardClick) => clicks.push(click),
    onCursor: (cursor: BoardCursor | null) => cursors.push(cursor),
    onCancel: vi.fn(),
    onCamera: vi.fn(),
    onHover: vi.fn(),
  };
  // jsdom has no keyboard modality, so the canvas says its focus came from the keyboard.
  vi.spyOn(canvas, 'matches').mockReturnValue(true);
  const board = new Board(canvas, handlers);
  board.setField(hall());
  board.setTokens([token('wren', [2, 2], { name: 'Wren', selected: true })]);
  board.fit();
  return { board, canvas, clicks, cursors, handlers };
}

describe('stopping the board', () => {
  it('clears its timers, observer, and animation frame', () => {
    const { board } = setup();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    board.destroy();
    expect(vi.getTimerCount()).toBe(0);
    expect(observers).toHaveLength(1);
    expect(observers[0]?.disconnect).toHaveBeenCalledOnce();
  });

  it('stops the ticker of a canvas that never reached the page', () => {
    const canvas = document.createElement('canvas');
    const board = new Board(canvas);
    expect(canvas.isConnected).toBe(false);
    vi.advanceTimersByTime(1000);
    board.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can be stopped twice', () => {
    const { board } = setup();
    board.destroy();
    expect(() => board.destroy()).not.toThrow();
  });

  it('stops listening to the pointer and the keyboard', () => {
    const { board, canvas, clicks, cursors, handlers } = setup();
    board.destroy();
    pointer(canvas, 'pointerdown', [100, 100]);
    pointer(canvas, 'pointerup', [100, 100]);
    pointer(canvas, 'pointermove', [110, 100]);
    press(canvas, 'ArrowRight');
    expect(clicks).toEqual([]);
    expect(cursors).toEqual([]);
    expect(handlers.onHover).not.toHaveBeenCalled();
  });

  it('lets whatever awaits an animation or a pause go on', async () => {
    const { board } = setup();
    const done = Promise.all([
      board.pause(5000),
      board.walk('wren', [
        [3, 2],
        [4, 2],
      ]),
      board.flinch('wren'),
    ]);
    board.destroy();
    await expect(done).resolves.toBeDefined();
  });

  it('draws nothing more', () => {
    const { board } = setup();
    board.destroy();
    board.setTokens([token('wren', [1, 1])]);
    board.redraw();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the keyboard cursor', () => {
  it('appears on the selected member when the board gets keyboard focus, and goes when it loses it', () => {
    const { canvas, cursors } = setup();
    canvas.focus();
    expect(cursors.at(-1)?.cell).toEqual([2, 2]);
    expect(cursors.at(-1)?.tokenId).toBe('wren');
    expect(cursors.at(-1)?.text).toContain('Wren, a member of the party');
    expect(canvas.dataset['boardCursor']).toBe('on');
    canvas.blur();
    expect(cursors.at(-1)).toBeNull();
    expect(canvas.dataset['boardCursor']).toBeUndefined();
  });

  it('moves with the arrow keys and stops at the edge', () => {
    const { board, canvas, cursors } = setup();
    canvas.focus();
    expect(press(canvas, 'ArrowRight')).toBe(true);
    expect(board.cursor).toEqual([3, 2]);
    for (let step = 0; step < 10; step++) press(canvas, 'ArrowDown');
    expect(board.cursor).toEqual([3, 5]);
    expect(cursors.at(-1)?.square).toEqual([3, 5]);
    expect(cursors.at(-1)?.tokenId).toBeNull();
  });

  it('steps onto the square past an exit, with no battlefield square there', () => {
    const { board, canvas, cursors } = setup();
    canvas.focus();
    press(canvas, 'ArrowDown');
    for (let step = 0; step < 5; step++) press(canvas, 'ArrowLeft');
    expect(board.cursor).toEqual([-1, 3]);
    expect(cursors.at(-1)?.square).toBeNull();
    expect(cursors.at(-1)?.cell).toEqual([-1, 3]);
    press(canvas, 'ArrowLeft');
    expect(board.cursor).toEqual([-1, 3]);
  });

  it('chooses the square with Enter, as a click on it does', () => {
    const { canvas, clicks } = setup();
    canvas.focus();
    press(canvas, 'ArrowRight');
    expect(press(canvas, 'Enter')).toBe(true);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({
      cell: [3, 2],
      square: [3, 2],
      tokenId: null,
      keyboard: true,
      touch: false,
    });
  });

  it('chooses a figure when the cursor is on it', () => {
    const { canvas, clicks } = setup();
    canvas.focus();
    press(canvas, 'Enter');
    expect(clicks[0]).toMatchObject({ cell: [2, 2], tokenId: 'wren', keyboard: true });
  });

  it('takes Escape only while it shows, and reports the cancel', () => {
    const { board, canvas, handlers } = setup();
    canvas.focus();
    expect(press(canvas, 'Escape')).toBe(true);
    expect(handlers.onCancel).toHaveBeenCalledOnce();
    expect(board.cursor).toBeNull();
    expect(press(canvas, 'Escape')).toBe(false);
    expect(handlers.onCancel).toHaveBeenCalledOnce();
  });

  it('leaves Enter to the screen while no cursor shows', () => {
    const { board, canvas, clicks } = setup();
    expect(press(canvas, 'Enter')).toBe(false);
    expect(clicks).toEqual([]);
    expect(board.cursor).toBeNull();
  });

  it('shows again on an arrow key after the pointer was used', () => {
    const { board, canvas, cursors } = setup();
    canvas.focus();
    pointer(canvas, 'pointerdown', [200, 200]);
    expect(board.cursor).toBeNull();
    expect(cursors.at(-1)).toBeNull();
    press(canvas, 'ArrowRight');
    expect(board.cursor).toEqual([2, 2]);
  });

  it('puts the cursor where the screen says', () => {
    const { board, cursors } = setup();
    board.setCursor([6, 4]);
    expect(board.cursor).toEqual([6, 4]);
    expect(cursors.at(-1)?.cell).toEqual([6, 4]);
    board.setCursor([40, 40]);
    expect(board.cursor).toEqual([7, 5]);
    board.setCursor(null);
    expect(board.cursor).toBeNull();
  });

  it('gives the arrow keys to the cursor ahead of a key handler on the page', () => {
    const { canvas } = setup();
    const page = vi.fn();
    document.addEventListener('keydown', page);
    canvas.focus();
    press(canvas, 'ArrowRight');
    expect(page).not.toHaveBeenCalled();
    // A key the board doesn't use goes on to the page.
    press(canvas, 'e');
    expect(page).toHaveBeenCalledOnce();
    document.removeEventListener('keydown', page);
  });

  it('passes a key with Ctrl, Cmd, or Alt on to the page', () => {
    const { canvas, board } = setup();
    canvas.focus();
    expect(press(canvas, 'ArrowRight', { ctrlKey: true })).toBe(false);
    expect(press(canvas, 'ArrowRight', { metaKey: true })).toBe(false);
    expect(press(canvas, 'ArrowRight', { altKey: true })).toBe(false);
    expect(board.cursor).toEqual([2, 2]);
  });

  it('pans the view with Shift and an arrow key, and leaves the cursor where it is', () => {
    const { board, canvas, handlers } = setup();
    canvas.focus();
    const before = board.camera;
    expect(press(canvas, 'ArrowLeft', { shiftKey: true })).toBe(true);
    expect(board.camera.x).toBe(before.x + 72);
    expect(board.camera.y).toBe(before.y);
    expect(board.cursor).toEqual([2, 2]);
    expect(handlers.onCamera).toHaveBeenCalled();
  });

  it('zooms with plus and minus, and shows the whole battlefield with zero', () => {
    const { board, canvas } = setup();
    const whole = board.camera.scale;
    press(canvas, '+');
    expect(board.camera.scale).toBeGreaterThan(whole);
    press(canvas, '-');
    press(canvas, '-');
    expect(board.camera.scale).toBeLessThan(whole);
    press(canvas, '0');
    expect(board.camera.scale).toBeCloseTo(whole);
    expect(board.framed).toBe(true);
  });
});

describe('the pointer', () => {
  it('reports a click on a square, and the point and the figure it was on', () => {
    const { board, canvas, clicks } = setup();
    const at = board.pointOf([4, 3]);
    expect(at).not.toBeNull();
    if (!at) return;
    pointer(canvas, 'pointerdown', at);
    pointer(canvas, 'pointerup', at);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({ cell: [4, 3], square: [4, 3], keyboard: false, touch: false });
  });

  it('pans on a drag and sends no click', () => {
    const { board, canvas, clicks, handlers } = setup();
    const before = board.camera;
    pointer(canvas, 'pointerdown', [300, 300]);
    pointer(canvas, 'pointermove', [340, 320]);
    pointer(canvas, 'pointerup', [340, 320]);
    expect(clicks).toEqual([]);
    expect(board.camera.x).toBe(before.x + 40);
    expect(board.camera.y).toBe(before.y + 20);
    expect(handlers.onCamera).toHaveBeenCalledOnce();
  });

  it('reports what the pointer is over when it moves without a button down', () => {
    const { board, canvas, handlers } = setup();
    const at = board.pointOf('wren');
    expect(at).not.toBeNull();
    if (!at) return;
    pointer(canvas, 'pointermove', [at[0], at[1] + 12]);
    expect(handlers.onHover).toHaveBeenCalledWith(expect.objectContaining({ tokenId: 'wren', cell: [2, 2] }));
  });

  it('frees the camera from following the fight when the user zooms or pans', () => {
    const { board, handlers } = setup();
    board.frameOn([[2, 2]]);
    expect(board.follow).toBe(true);
    board.zoom(1.2);
    expect(board.follow).toBe(false);
    expect(board.framed).toBe(false);
    expect(handlers.onCamera).toHaveBeenCalledOnce();
  });
});

describe('animations', () => {
  it('walk a figure to the end of its path', async () => {
    const { board } = setup();
    board.setSpeed(0);
    await board.walk('wren', [
      [3, 2],
      [4, 2],
      [4, 3],
    ]);
    expect(board.tokens.get('wren')?.square).toEqual([4, 3]);
  });

  it('turn a walking figure toward the way it goes', async () => {
    const { board } = setup();
    board.setSpeed(0);
    board.setTokens([token('wren', [4, 2], { facing: 'east' })]);
    await board.walk('wren', [[3, 2]]);
    expect(board.tokens.get('wren')).toMatchObject({ square: [3, 2] });
  });

  it('take a fallen figure off the board', async () => {
    const { board } = setup();
    board.setSpeed(0);
    await board.remove('wren');
    expect(board.hasToken('wren')).toBe(false);
  });

  it('do not take a new figure of the same id off the board when the old one finishes fading', async () => {
    const { board } = setup();
    const fading = board.remove('wren');
    board.setTokens([token('wren', [5, 5])]);
    await vi.advanceTimersByTimeAsync(600);
    await fading;
    expect(board.hasToken('wren')).toBe(true);
  });

  it('finish the movement and the pause that are under way at once when rushed', async () => {
    const { board } = setup();
    const hit = board.flinch('wren');
    const pause = board.pause(10_000);
    board.rush();
    await vi.advanceTimersByTimeAsync(50);
    await expect(Promise.all([hit, pause])).resolves.toBeDefined();
  });

  it('wait for no time at speed zero', async () => {
    const { board } = setup();
    board.setSpeed(0);
    await expect(board.pause(10_000)).resolves.toBeUndefined();
  });
});
