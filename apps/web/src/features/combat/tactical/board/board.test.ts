import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Board } from './board';
import { fakeContext, hall, installCanvas, sizedCanvas, token } from './testSupport';
import type { BoardClick, BoardCursor } from './types';

const observers: { disconnect: ReturnType<typeof vi.fn>; resized: () => void }[] = [];

class SpyObserver {
  disconnect = vi.fn();
  constructor(readonly resized: () => void) {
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

function pointer(
  canvas: HTMLCanvasElement,
  type: string,
  at: readonly [number, number],
  { id = 1, kind = 'mouse' }: { id?: number; kind?: 'mouse' | 'touch' } = {},
): void {
  const event = new MouseEvent(type, { clientX: at[0], clientY: at[1], bubbles: true });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: kind });
  canvas.dispatchEvent(event);
}

/** A point just inside the bottom left corner of a square, which no figure covers. */
function cornerOf(board: Board, square: [number, number]): [number, number] {
  const [x, y] = board.pointOf(square) ?? [0, 0];
  const half = 12 * board.camera.scale;
  return [x - half + 1, y + half - 1];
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
    expect(cursors.at(-1)?.text).toBe("Floor, Wren's square.");
    expect(canvas.dataset['boardCursor']).toBe('on');
    canvas.blur();
    expect(cursors.at(-1)).toBeNull();
    expect(canvas.dataset['boardCursor']).toBeUndefined();
  });

  it('appears where the screen says, and only for an arrow key when the screen says nowhere', () => {
    const { board, canvas, handlers } = setup();
    let start: [number, number] | null = [3, 4];
    board.setHandlers({ ...handlers, cursorStart: () => start });
    canvas.focus();
    expect(board.cursor).toEqual([3, 4]);
    canvas.blur();
    start = null;
    canvas.focus();
    expect(board.cursor).toBeNull();
    press(canvas, 'ArrowRight');
    expect(board.cursor).toEqual([2, 2]);
  });

  it('says its square again when a body comes to lie there', () => {
    const { board, canvas, cursors } = setup();
    canvas.focus();
    press(canvas, 'ArrowRight');
    const heard = cursors.length;
    board.setBodies([{ square: [5, 5], name: 'Tomas' }]);
    expect(cursors).toHaveLength(heard);
    board.setBodies([{ square: [3, 2], name: 'Tomas' }]);
    expect(cursors.at(-1)?.text).toMatch(/^Body of Tomas/);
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

  it('chooses once while Enter is held', () => {
    const { canvas, clicks } = setup();
    canvas.focus();
    press(canvas, 'Enter');
    press(canvas, 'Enter', { repeat: true });
    expect(clicks).toHaveLength(1);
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

  it('goes to the square that the pointer moves to, and Enter chooses that one', () => {
    const { board, canvas, clicks, cursors, handlers } = setup();
    canvas.focus();
    pointer(canvas, 'pointermove', board.pointOf([5, 3]) ?? [0, 0]);
    expect(board.cursor).toEqual([5, 3]);
    expect(cursors.at(-1)?.cell).toEqual([5, 3]);
    expect(handlers.onHover).toHaveBeenLastCalledWith(expect.objectContaining({ cell: [5, 3] }));
    press(canvas, 'Enter');
    expect(clicks.at(-1)).toMatchObject({ cell: [5, 3], keyboard: true });
    press(canvas, 'ArrowRight');
    expect(board.cursor).toEqual([6, 3]);
  });

  it('stays where an arrow key put it while the mouse rests or trembles', () => {
    const { board, canvas } = setup();
    canvas.focus();
    const [x, y] = board.pointOf([5, 3]) ?? [0, 0];
    pointer(canvas, 'pointermove', [x, y]);
    press(canvas, 'ArrowRight');
    // The browser reports the pointer again where it was when something under it changes.
    pointer(canvas, 'pointermove', [x, y]);
    pointer(canvas, 'pointermove', [x + 1, y]);
    expect(board.cursor).toEqual([6, 3]);
    pointer(canvas, 'pointermove', [x + 5, y]);
    expect(board.cursor).toEqual([5, 3]);
  });

  it('stays where it is when a menu closes over a mouse at rest', () => {
    const { board, canvas } = setup();
    canvas.focus();
    pointer(canvas, 'pointermove', board.pointOf([5, 3]) ?? [0, 0]);
    const [x, y] = board.pointOf([6, 4]) ?? [0, 0];
    const move = new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true });
    document.body.dispatchEvent(move);
    pointer(canvas, 'pointermove', [x, y]);
    expect(board.cursor).toEqual([5, 3]);
  });

  it('goes away while the pointer is off the battlefield, and comes back with it', () => {
    const { board, canvas } = setup();
    canvas.focus();
    pointer(canvas, 'pointermove', board.pointOf([-3, 3]) ?? [0, 0]);
    expect(board.cursor).toBeNull();
    pointer(canvas, 'pointermove', board.pointOf([4, 3]) ?? [0, 0]);
    expect(board.cursor).toEqual([4, 3]);
    pointer(canvas, 'pointerleave', [0, 0]);
    expect(board.cursor).toEqual([4, 3]);
  });

  it('goes with a click to the figure whose head was clicked', () => {
    const { board, canvas, clicks } = setup();
    canvas.focus();
    press(canvas, 'ArrowRight');
    const [x, y] = board.pointOf('wren') ?? [0, 0];
    pointer(canvas, 'pointermove', [x, y + 1]);
    pointer(canvas, 'pointerdown', [x, y + 1]);
    pointer(canvas, 'pointerup', [x, y + 1]);
    expect(clicks.at(-1)).toMatchObject({ tokenId: 'wren', square: [2, 2], cell: [2, 2] });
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
    expect(handlers.onCamera).not.toHaveBeenCalled();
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
    board.rush();
    expect(board.camera.scale).toBeCloseTo(whole);
    expect(board.whole).toBe(true);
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

  it('takes the whole square of a figure for the figure, as Enter does', () => {
    const { board, canvas, clicks, handlers } = setup();
    // The bottom left corner of the square is beside the feet.
    const corner = cornerOf(board, [2, 2]);
    pointer(canvas, 'pointermove', corner);
    expect(handlers.onHover).toHaveBeenLastCalledWith(
      expect.objectContaining({ tokenId: 'wren', cell: [2, 2] }),
    );
    pointer(canvas, 'pointerdown', corner);
    pointer(canvas, 'pointerup', corner);
    expect(clicks.at(-1)).toMatchObject({ tokenId: 'wren', cell: [2, 2] });
  });

  it.each([-1, 1])('makes no click when the press ends on another square, %s pixel over the edge', (side) => {
    const { board, canvas, clicks } = setup();
    const [x, y] = board.pointOf([5, 3]) ?? [0, 0];
    const edge = x + (side * 24 * board.camera.scale) / 2;
    const from: [number, number] = [edge - side, y];
    const to: [number, number] = [edge + side, y];
    pointer(canvas, 'pointerdown', from);
    pointer(canvas, 'pointerup', to);
    expect(clicks).toEqual([]);
    pointer(canvas, 'pointerdown', from);
    pointer(canvas, 'pointerup', from);
    expect(clicks.at(-1)?.cell).toEqual([5, 3]);
  });

  it('makes no click when the turn passes during the press, even when it comes back', () => {
    const { board, canvas, clicks } = setup();
    const at = board.pointOf([4, 3]) ?? [0, 0];
    board.setTurn('wren');
    pointer(canvas, 'pointerdown', at);
    board.setTurn('orc');
    board.setTurn('wren');
    pointer(canvas, 'pointerup', at);
    expect(clicks).toEqual([]);
    pointer(canvas, 'pointerdown', at);
    board.setTurn('wren');
    pointer(canvas, 'pointerup', at);
    expect(clicks).toHaveLength(1);
  });

  it('opens no menu for a long press during which the turn passes', () => {
    const { board, canvas, handlers } = setup();
    const onContext = vi.fn();
    Object.assign(handlers, { onContext });
    const at = board.pointOf([4, 3]) ?? [0, 0];
    board.setTurn('wren');
    pointer(canvas, 'pointerdown', at, { kind: 'touch' });
    board.setTurn('orc');
    vi.advanceTimersByTime(1000);
    // A phone's browser can raise the event of its own long press too.
    canvas.dispatchEvent(new MouseEvent('contextmenu', { clientX: at[0], clientY: at[1], bubbles: true }));
    expect(onContext).not.toHaveBeenCalled();
    pointer(canvas, 'pointerup', at, { kind: 'touch' });
    pointer(canvas, 'pointerdown', at, { kind: 'touch' });
    vi.advanceTimersByTime(1000);
    expect(onContext).toHaveBeenCalledOnce();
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
    expect(handlers.onCamera).not.toHaveBeenCalled();
  });

  it('reports what the pointer is over when it moves without a button down', () => {
    const { board, canvas, handlers } = setup();
    const at = board.pointOf('wren');
    expect(at).not.toBeNull();
    if (!at) return;
    pointer(canvas, 'pointermove', [at[0], at[1] + 12]);
    expect(handlers.onHover).toHaveBeenCalledWith(expect.objectContaining({ tokenId: 'wren', cell: [2, 2] }));
  });

  it('fits the battlefield again when something covers the edge, and leaves a view the user moved alone', () => {
    const { board, canvas } = setup();
    const east = () => board.pointOf([hall().width - 1, 0])?.[0] ?? Infinity;
    expect(east()).toBeGreaterThan(canvas.clientWidth / 2);
    board.setCovered(canvas.clientWidth / 2);
    expect(east()).toBeLessThan(canvas.clientWidth / 2);
    board.zoom(1.2);
    const moved = east();
    board.setCovered(0);
    expect(east()).toBe(moved);
  });

  it('stops showing the whole battlefield when the user zooms, and says so once', () => {
    const { board, handlers } = setup();
    board.zoom(1.2);
    board.zoom(1.2);
    expect(board.whole).toBe(false);
    expect(handlers.onCamera).toHaveBeenCalledExactlyOnceWith(false);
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

describe('a new set of figures during an animation', () => {
  it('leaves a walk to finish on the end of its path', async () => {
    const { board } = setup();
    const figure = board.tokens.get('wren');
    const walking = board.walk('wren', [
      [3, 2],
      [4, 2],
      [5, 2],
    ]);
    await vi.advanceTimersByTimeAsync(60);
    board.setTokens([token('wren', [2, 2], { name: 'Wren', selected: true })]);
    expect(board.tokens.get('wren')).toBe(figure);
    await vi.advanceTimersByTimeAsync(2000);
    await walking;
    expect(board.tokens.get('wren')?.square).toEqual([5, 2]);
    expect(board.tokens.get('wren')).toBe(figure);
  });

  it('gives a figure that is not moving the square and the fields it is given', () => {
    const { board } = setup();
    board.setTokens([token('wren', [4, 4], { name: 'Wren the bold', side: 'monsters' })]);
    expect(board.tokens.get('wren')).toMatchObject({ square: [4, 4], pos: [4, 4], name: 'Wren the bold' });
  });

  it('keeps a figure that is fading until it has gone, and drops it then', async () => {
    const { board } = setup();
    const fading = board.remove('wren');
    board.setTokens([]);
    expect(board.hasToken('wren')).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    await fading;
    expect(board.hasToken('wren')).toBe(false);
  });

  it('keeps a missile in flight when the highlights change', async () => {
    const rotate = vi.fn();
    const scene = fakeContext();
    scene['rotate'] = rotate;
    class Recording {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext(): Record<string, unknown> {
        return scene;
      }
    }
    vi.stubGlobal('OffscreenCanvas', Recording);
    const { board } = setup();
    board.setTokens([
      token('wren', [2, 2], { name: 'Wren', selected: true }),
      token('orc', [6, 2], { side: 'monsters' }),
    ]);
    await vi.advanceTimersByTimeAsync(50);
    rotate.mockClear();
    const flight = board.strike('wren', 'orc', true);
    await vi.advanceTimersByTimeAsync(80);
    expect(rotate).toHaveBeenCalled();
    rotate.mockClear();
    board.setHighlights({ hover: [4, 4] });
    await vi.advanceTimersByTimeAsync(40);
    expect(rotate).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await flight;
    rotate.mockClear();
    await vi.advanceTimersByTimeAsync(300);
    expect(rotate).not.toHaveBeenCalled();
  });

  it('moves a figure that is patched onto a square', () => {
    const { board } = setup();
    board.patchToken('wren', { square: [4, 4] });
    expect(board.tokens.get('wren')).toMatchObject({ square: [4, 4], pos: [4, 4] });
  });
});

describe('skipping the playback', () => {
  it('finishes the steps that are under way and every one that follows', async () => {
    const { board } = setup();
    const walking = board.walk('wren', [
      [3, 2],
      [4, 2],
      [5, 2],
      [6, 2],
    ]);
    board.rush();
    await walking;
    expect(board.tokens.get('wren')?.square).toEqual([6, 2]);
    await board.walk('wren', [[6, 3]]);
    await board.pause(10_000);
    await board.flinch('wren');
    expect(board.tokens.get('wren')?.square).toEqual([6, 3]);
  });

  it('goes back to the animation speed when it ends', async () => {
    const { board } = setup();
    board.rush();
    board.endRush();
    let waited = false;
    void board.pause(1000).then(() => (waited = true));
    await Promise.resolve();
    expect(waited).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(waited).toBe(true);
  });
});

describe('the screen density', () => {
  it('is watched for a change of its own, and the watch ends with the board', () => {
    const queries: { query: string; listeners: Set<() => void> }[] = [];
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => {
        const entry = { query, listeners: new Set<() => void>() };
        queries.push(entry);
        return {
          matches: false,
          addEventListener: (_type: string, listener: () => void) => entry.listeners.add(listener),
          removeEventListener: (_type: string, listener: () => void) => entry.listeners.delete(listener),
        };
      }),
    );
    const { board, canvas } = setup();
    const density = queries.filter((entry) => entry.query.includes('dppx'));
    expect(density).toHaveLength(1);
    expect(density[0]?.query).toBe('(resolution: 1dppx)');
    expect(canvas.width).toBe(800);
    vi.stubGlobal('devicePixelRatio', 2);
    for (const listener of [...(density[0]?.listeners ?? [])]) listener();
    expect(canvas.width).toBe(1600);
    expect(density[0]?.listeners.size).toBe(0);
    const next = queries.filter((entry) => entry.query.includes('dppx')).at(-1);
    expect(next?.query).toBe('(resolution: 2dppx)');
    expect(next?.listeners.size).toBe(1);
    board.destroy();
    expect(next?.listeners.size).toBe(0);
  });
});

describe('the name over a figure', () => {
  it('goes to whichever of the pointer and the cursor moved last', async () => {
    const main = fakeContext();
    const fillText = vi.fn();
    main['fillText'] = fillText;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
      () => main as unknown as CanvasRenderingContext2D,
    );
    const { board, canvas } = setup();
    board.setTokens([
      token('wren', [2, 2], { name: 'Wren', selected: true }),
      token('orc', [5, 2], { name: 'Orc', side: 'monsters' }),
    ]);
    const named = async (): Promise<string[]> => {
      fillText.mockClear();
      await vi.advanceTimersByTimeAsync(50);
      return [...new Set(fillText.mock.calls.map((call: unknown[]) => String(call[0])))];
    };
    board.setHighlights({ hover: [5, 2] });
    expect(await named()).toEqual(['Orc']);
    canvas.focus();
    expect(await named()).toEqual(['Wren']);
    board.setHighlights({ hover: null });
    board.setHighlights({ hover: [5, 2] });
    expect(await named()).toEqual(['Orc']);
  });
});

describe('the cursor and a change of the scene', () => {
  it('reports the square it comes back to when the battlefield shrinks', () => {
    const { board, cursors } = setup();
    board.setCursor([7, 5]);
    const before = cursors.length;
    board.setField(hall({ width: 4, height: 3, exits: [] }));
    expect(board.cursor).toEqual([3, 2]);
    expect(cursors.length).toBe(before + 1);
    expect(cursors.at(-1)?.cell).toEqual([3, 2]);
  });

  it('reports the square again when a figure leaves it or comes onto it', () => {
    const { board, canvas, cursors } = setup();
    canvas.focus();
    expect(cursors.at(-1)?.tokenId).toBe('wren');
    board.setTokens([token('wren', [4, 4], { name: 'Wren', selected: true })]);
    expect(cursors.at(-1)?.tokenId).toBeNull();
    expect(cursors.at(-1)?.text).toBe('Floor, 2 squares north and 2 west of Wren.');
    board.setTokens([
      token('wren', [4, 4], { name: 'Wren', selected: true }),
      token('orc', [2, 2], { name: 'Orc', side: 'monsters' }),
    ]);
    expect(cursors.at(-1)?.tokenId).toBe('orc');
    const count = cursors.length;
    board.patchToken('orc', { square: [3, 3] });
    expect(cursors.length).toBe(count + 1);
    expect(cursors.at(-1)?.tokenId).toBeNull();
    board.setTokens([
      token('wren', [4, 4], { name: 'Wren', selected: true }),
      token('orc', [3, 3], { name: 'Orc', side: 'monsters', hp: { current: 1, max: 4 } }),
    ]);
    expect(cursors.length).toBe(count + 1);
  });
});

describe('the first battlefield', () => {
  it('shows all of it until something is framed', () => {
    const canvas = sizedCanvas();
    const board = new Board(canvas);
    board.setField(hall());
    expect(board.whole).toBe(true);
    expect(board.camera.scale).toBeGreaterThan(1);
  });

  it('leaves the camera to what the screen framed first', () => {
    const canvas = sizedCanvas();
    const board = new Board(canvas);
    board.frameOn([[1, 1]]);
    board.setField(hall());
    expect(board.whole).toBe(false);
  });
});

describe('following the fight', () => {
  /** A battlefield too large for the close view, with Wren in the west, an orc in the east, and Follow on. */
  function battle({ width = 40, height = 30, follow = true } = {}) {
    const canvas = sizedCanvas();
    const onCamera = vi.fn();
    const onHover = vi.fn();
    const onClick = vi.fn();
    const board = new Board(canvas, { onCamera, onHover, onClick });
    board.setSpeed(0);
    board.setField(hall({ width, height, exits: [] }));
    board.setTokens([
      token('wren', [5, 15], { selected: true }),
      token('orc', [Math.min(35, width - 1), Math.min(15, height - 1)], { side: 'monsters' }),
    ]);
    board.setFollow(follow);
    return { board, canvas, onCamera, onHover, onClick };
  }
  /** Whether a square shows whole on the canvas. */
  const shows = (board: Board, square: [number, number]) => {
    const [x, y] = board.pointOf(square) ?? [NaN, NaN];
    const half = board.camera.scale * 12;
    return x >= half && y >= half && x <= 800 - half && y <= 600 - half;
  };

  it('closes in on the first turn of the battle, to squares of 48 pixels', () => {
    const { board, onCamera } = battle();
    expect(board.whole).toBe(true);
    board.startTurn('orc', 2);
    expect(board.camera.scale).toBe(2);
    expect(shows(board, [35, 15])).toBe(true);
    expect(onCamera).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('pans to a turn that starts out of view, and moves nothing for one in view', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    const east = board.camera;
    board.startTurn('orc', 2);
    expect(board.camera).toBe(east);
    board.startTurn('wren', 4);
    expect(board.camera).not.toBe(east);
    expect(shows(board, [5, 15])).toBe(true);
    expect(board.camera.scale).toBe(2);
  });

  it('shows the acting figure above a sheet that opens after the turn starts', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    const before = board.pointOf([35, 15]);
    expect(before?.[1]).toBeGreaterThan(200);
    board.setCovered(0, 400);
    const [, y] = board.pointOf([35, 15]) ?? [0, NaN];
    expect(y).toBeGreaterThan(24);
    expect(y).toBeLessThan(200 - 24);
  });

  it('keeps the view where the user dragged it when a sheet opens with Follow off', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    board.setFollow(false);
    board.pan(90, 0);
    const dragged = board.camera;
    board.setCovered(0, 400);
    expect(board.camera).toBe(dragged);
  });

  it('fits the whole battlefield above a sheet, each time the sheet changes its height', () => {
    const { board } = battle();
    const corners: [number, number][] = [
      [0, 0],
      [39, 29],
    ];
    const above = (height: number) =>
      corners.every((corner) => shows(board, corner) && (board.pointOf(corner)?.[1] ?? NaN) < height);
    const scale = board.camera.scale;
    board.setCovered(0, 400);
    expect(above(200)).toBe(true);
    board.setCovered(0, 300);
    expect(above(300)).toBe(true);
    // A drag moves the view only until the sheet opens or closes, while the camera follows the fight.
    board.pan(500, 500);
    board.setCovered(0, 0);
    expect(above(600)).toBe(true);
    expect(board.camera.scale).toBe(scale);
  });

  it('shows a small battlefield whole again when the sheet that made the view close in goes', () => {
    const { board } = battle({ width: 10, height: 8 });
    board.setCovered(0, 400);
    board.startTurn('orc', 2);
    expect(board.whole).toBe(false);
    board.setCovered(0, 0);
    expect(board.whole).toBe(true);
  });

  it('shows the target of a pick above a sheet that opens over it', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    board.setStill(true);
    board.setCursor([33, 20]);
    board.setCovered(0, 400);
    expect(shows(board, [33, 20])).toBe(true);
    expect(board.pointOf([33, 20])?.[1]).toBeLessThan(200 - 24);
    expect(board.camera.scale).toBe(2);
  });

  it('shows the stored target of a pick above a sheet that took the focus', () => {
    const { board, canvas } = battle();
    vi.spyOn(canvas, 'matches').mockReturnValue(true);
    board.setHandlers({ cursorStart: () => [33, 20] });
    board.startTurn('orc', 2);
    board.setStill(true);
    canvas.focus();
    canvas.blur();
    board.setCovered(0, 400);
    expect(shows(board, [33, 20])).toBe(true);
    expect(board.pointOf([33, 20])?.[1]).toBeLessThan(200 - 24);
  });

  it('starts a glide from where the view is when a frame began before it', () => {
    let frame: FrameRequestCallback = () => undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    });
    const { board } = battle();
    board.startTurn('orc', 2);
    const { x, y } = board.camera;
    board.setSpeed(1);
    board.startTurn('wren', 4);
    frame(performance.now() - 60);
    expect(board.camera.x).toBeCloseTo(x);
    expect(board.camera.y).toBeCloseTo(y);
    vi.unstubAllGlobals();
  });

  it('moves nothing with Follow off, and shows the acting figure when it goes on', () => {
    const { board } = battle({ follow: false });
    board.startTurn('orc', 2);
    expect(board.whole).toBe(true);
    board.toggleWhole();
    const before = board.camera;
    board.startTurn('wren', 4);
    board.show([5, 28], 2);
    expect(board.camera).toBe(before);
    board.setFollow(true);
    expect(shows(board, [5, 15])).toBe(true);
  });

  it('never moves in a battlefield that fits at the close scale, until the user zooms', () => {
    const { board, onCamera } = battle({ width: 10, height: 8 });
    const whole = board.camera;
    board.startTurn('orc', 2);
    board.show([0, 0], 2);
    board.toggleWhole();
    board.centreOn([0, 0]);
    expect(board.camera).toEqual(whole);
    expect(board.whole).toBe(true);
    expect(onCamera).not.toHaveBeenCalled();
    board.zoom(3);
    board.show([0, 0], 1);
    expect(board.whole).toBe(false);
    expect(shows(board, [0, 0])).toBe(true);
  });

  it('goes between the whole battlefield and the acting figure at the scale of the last zoom', () => {
    const { board } = battle();
    const whole = board.camera;
    board.startTurn('orc', 2);
    board.zoom(1.5);
    board.toggleWhole();
    expect(board.camera).toEqual(whole);
    board.show([5, 15], 2);
    expect(board.camera).toEqual(whole);
    board.toggleWhole();
    expect(board.camera.scale).toBe(3);
    expect(shows(board, [35, 15])).toBe(true);
  });

  it('goes back to the selected member between rounds', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    board.startTurn(null);
    board.toggleWhole();
    board.toggleWhole();
    expect(shows(board, [5, 15])).toBe(true);
    expect(shows(board, [35, 15])).toBe(false);
  });

  it('keeps the scale that the user zoomed to before the first turn', () => {
    const { board } = battle();
    board.zoom(1.5);
    const { scale } = board.camera;
    board.startTurn('orc', 2);
    expect(board.camera.scale).toBe(scale);
    expect(shows(board, [35, 15])).toBe(true);
  });

  it('shows no square that the party has not seen', () => {
    const { board } = battle();
    board.setField(hall({ width: 40, height: 30, exits: [], seen: [[5, 15]] }));
    board.startTurn('wren', 4);
    const before = board.camera;
    board.startTurn('orc', 2);
    board.show([35, 15], 2);
    expect(board.camera).toBe(before);
  });

  it('leaves the whole battlefield where the user dragged it as the party sees more', () => {
    const { board } = battle({ follow: false });
    board.pan(30, 0);
    const before = board.camera;
    board.setField(hall({ width: 40, height: 30, exits: [], seen: [[5, 15]] }));
    expect(board.camera).toBe(before);
  });

  it('leaves what is in view where it is when the battlefield grows to the west', () => {
    const { board } = battle();
    board.startTurn('wren', 4);
    const before = board.pointOf([5, 15]);
    board.setField(hall({ width: 44, height: 33, origin: [-4, -3], exits: [] }));
    expect(board.pointOf([5, 15])).toEqual(before);
  });

  it('glides over a beat, without making the playback wait, and jumps when the playback is skipped', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    board.setSpeed(1);
    const east = board.camera;
    board.startTurn('wren', 4);
    expect(board.camera).toBe(east);
    board.rush();
    expect(shows(board, [5, 15])).toBe(true);
    board.startTurn('orc', 2);
    expect(shows(board, [35, 15])).toBe(true);
  });

  it('holds still under a press, so the click lands on what it was aimed at, and then goes on', () => {
    const { board, canvas, onClick } = battle();
    board.startTurn('orc', 2);
    board.setSpeed(1);
    const at = board.pointOf([34, 15]) ?? [0, 0];
    pointer(canvas, 'pointerdown', at);
    board.startTurn('wren', 4);
    vi.advanceTimersByTime(400);
    pointer(canvas, 'pointerup', at);
    expect(onClick).toHaveBeenCalledWith(expect.objectContaining({ cell: [34, 15] }));
    board.rush();
    expect(shows(board, [5, 15])).toBe(true);
  });

  it('holds a jump under a press too, as with reduced motion', () => {
    const { board, canvas, onClick } = battle();
    board.startTurn('orc', 2);
    const before = board.camera;
    const at = board.pointOf([34, 15]) ?? [0, 0];
    pointer(canvas, 'pointerdown', at);
    board.startTurn('wren', 4);
    board.setCovered(0, 300);
    expect(board.camera).toBe(before);
    pointer(canvas, 'pointerup', at);
    expect(onClick).toHaveBeenCalledWith(expect.objectContaining({ cell: [34, 15] }));
    expect(shows(board, [5, 15])).toBe(true);
  });

  it('holds the whole battlefield still under a press, and fits it again afterwards', () => {
    const { board, canvas } = battle();
    const before = board.camera;
    pointer(canvas, 'pointerdown', [400, 300]);
    board.setCovered(200);
    expect(board.camera).toBe(before);
    pointer(canvas, 'pointerup', [400, 300]);
    expect(board.camera.scale).toBeLessThan(before.scale);
  });

  it.each([0, 1])('waits for a pick to end, at speed %d', (speed) => {
    const { board, canvas, onHover } = battle();
    board.startTurn('orc', 2);
    board.setSpeed(speed);
    pointer(canvas, 'pointermove', [400, 300]);
    onHover.mockClear();
    const before = board.camera;
    board.setStill(true);
    board.startTurn('wren', 4);
    board.show([5, 28], 2);
    vi.advanceTimersByTime(600);
    expect(board.camera).toBe(before);
    expect(onHover).not.toHaveBeenCalled();
    board.setStill(false);
    board.rush();
    expect(shows(board, [5, 28])).toBe(true);
  });

  it('stops on its way when a pick opens, and goes on when it ends', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    board.setSpeed(1);
    board.startTurn('wren', 4);
    vi.advanceTimersByTime(100);
    const partway = board.camera;
    board.setStill(true);
    vi.advanceTimersByTime(600);
    expect(board.camera).toBe(partway);
    board.setStill(false);
    vi.advanceTimersByTime(600);
    expect(shows(board, [5, 15])).toBe(true);
  });

  it('goes where the user sends it while a pick is open', () => {
    const { board } = battle();
    board.startTurn('orc', 2);
    board.setStill(true);
    board.startTurn('wren', 4);
    const { x, y } = board.camera;
    board.pan(10, 0);
    expect(board.camera).toMatchObject({ x: x + 10, y });
    board.toggleWhole();
    expect(board.whole).toBe(true);
    expect(board.camera.scale).toBeLessThan(2);
  });

  it('stops where it is when Follow goes off on the way, and stays there', () => {
    const { board, canvas } = battle();
    board.startTurn('orc', 2);
    board.setSpeed(1);
    board.startTurn('wren', 4);
    vi.advanceTimersByTime(100);
    const partway = board.camera;
    expect(shows(board, [5, 15])).toBe(false);
    board.setFollow(false);
    vi.advanceTimersByTime(600);
    pointer(canvas, 'pointerdown', [400, 300]);
    pointer(canvas, 'pointerup', [400, 300]);
    vi.advanceTimersByTime(600);
    expect(board.camera).toBe(partway);
  });

  it('closes in all the way when Follow goes off and on during the first turn', () => {
    const { board } = battle();
    board.setSpeed(1);
    board.startTurn('orc', 2);
    vi.advanceTimersByTime(100);
    board.setFollow(false);
    expect(board.camera.scale).toBeLessThan(2);
    board.setFollow(true);
    board.rush();
    expect(board.camera.scale).toBe(2);
    expect(shows(board, [35, 15])).toBe(true);
  });

  it('keeps the framing of the referee lens when a turn starts', () => {
    const { board } = battle();
    board.frameOn([
      [5, 15],
      [35, 15],
    ]);
    const framed = board.camera;
    board.startTurn('orc', 2, false);
    board.startTurn('wren', 4);
    board.show([35, 15], 2);
    expect(board.camera).toBe(framed);
  });

  it('leaves the framing of the lens alone on a small board, where the battlefield is off centre', () => {
    const { board, canvas } = battle({ width: 40, height: 10 });
    Object.defineProperty(canvas, 'clientWidth', { value: 320 });
    Object.defineProperty(canvas, 'clientHeight', { value: 320 });
    observers.at(-1)?.resized();
    board.frameOn([
      [28, 9],
      [35, 9],
    ]);
    const framed = board.camera;
    board.startTurn('orc', 2);
    board.startTurn('orc', 2);
    expect(board.camera).toBe(framed);
  });

  it('reads a click against the view on screen until the next one is painted', () => {
    const { board, canvas, onClick } = battle();
    board.startTurn('orc', 2);
    vi.advanceTimersByTime(50);
    const at = board.pointOf([34, 15]) ?? [0, 0];
    board.startTurn('wren', 4);
    pointer(canvas, 'pointerdown', at);
    vi.advanceTimersByTime(50);
    pointer(canvas, 'pointerup', at);
    expect(onClick).toHaveBeenLastCalledWith(expect.objectContaining({ cell: [34, 15] }));
    pointer(canvas, 'pointerdown', at);
    pointer(canvas, 'pointerup', at);
    expect(onClick).not.toHaveBeenLastCalledWith(expect.objectContaining({ cell: [34, 15] }));
  });

  it('closes in all the way after a pick that opens on the way and puts the cursor on a square', () => {
    const { board } = battle();
    board.setSpeed(1);
    board.startTurn('orc', 2);
    vi.advanceTimersByTime(100);
    board.setStill(true);
    board.setCursor([34, 15]);
    expect(board.camera.scale).toBeLessThan(2);
    board.setStill(false);
    vi.advanceTimersByTime(600);
    expect(board.camera.scale).toBe(2);
    expect(shows(board, [35, 15])).toBe(true);
  });

  it('closes in at the next turn when the user moved the view during that pick', () => {
    const { board } = battle();
    board.setSpeed(1);
    board.startTurn('orc', 2);
    vi.advanceTimersByTime(100);
    board.setStill(true);
    board.pan(10, 0);
    board.setStill(false);
    board.setSpeed(0);
    board.startTurn('wren', 4);
    expect(board.camera.scale).toBe(2);
    expect(shows(board, [5, 15])).toBe(true);
  });

  it('stops each time Follow goes off while the view closes in', () => {
    const { board } = battle();
    board.setSpeed(1);
    board.startTurn('orc', 2);
    vi.advanceTimersByTime(60);
    board.setFollow(false);
    board.setFollow(true);
    vi.advanceTimersByTime(60);
    board.setFollow(false);
    const before = board.camera;
    expect(before.scale).toBeLessThan(2);
    vi.advanceTimersByTime(600);
    expect(board.camera).toBe(before);
  });

  it.each(['lost capture', 'a release outside the board'])('lets go of a press after %s', (how) => {
    const { board, canvas, onClick } = battle();
    board.startTurn('orc', 2);
    pointer(canvas, 'pointerdown', [400, 300]);
    if (how === 'lost capture') pointer(canvas, 'lostpointercapture', [400, 300]);
    else {
      const up = new MouseEvent('pointerup', { clientX: 900, clientY: 300, bubbles: true });
      Object.defineProperty(up, 'pointerId', { value: 1 });
      document.body.dispatchEvent(up);
    }
    expect(onClick).not.toHaveBeenCalled();
    board.startTurn('wren', 4);
    expect(shows(board, [5, 15])).toBe(true);
  });

  it('moves nothing for the turn of a creature that the party cannot see', () => {
    const { board } = battle();
    board.startTurn('ghost', 2);
    expect(board.whole).toBe(true);
    board.startTurn('orc', 2);
    const before = board.camera;
    board.startTurn('ghost', 2);
    board.setCovered(0, 100);
    expect(board.camera).toBe(before);
  });

  it.each([true, false])('takes a new size of the canvas, with Follow %s', (follow) => {
    const { board, canvas } = battle({ follow: false });
    board.centreOn([35, 15]);
    board.setFollow(follow);
    board.startTurn('orc', 2);
    const before = board.camera;
    Object.defineProperty(canvas, 'clientWidth', { value: 300 });
    observers[observers.length - 1]?.resized();
    if (follow) expect((board.pointOf([35, 15]) ?? [NaN])[0]).toBeLessThan(300);
    else expect(board.camera).toBe(before);
  });

  it('leaves the square alone when the view moves under a resting mouse, and a click there only points first', () => {
    const { board, canvas, onHover } = battle();
    const clicks = vi.fn();
    board.setHandlers({ onHover, onClick: clicks });
    board.startTurn('orc', 2);
    pointer(canvas, 'pointermove', [400, 300]);
    const square = onHover.mock.lastCall?.[0].cell;
    board.startTurn('wren', 4);
    expect(onHover.mock.lastCall?.[0]).toMatchObject({ cell: square, point: board.pointOf(square) });
    const click = () => {
      pointer(canvas, 'pointerdown', [400, 300]);
      pointer(canvas, 'pointerup', [400, 300]);
    };
    click();
    expect(clicks).not.toHaveBeenCalled();
    const next = onHover.mock.lastCall?.[0].cell;
    expect(next).not.toEqual(square);
    click();
    expect(clicks).toHaveBeenCalledWith(expect.objectContaining({ cell: next }));
  });
});

describe('a choice past an exit', () => {
  it('is told by the exit edge, outside the battlefield or inside its bounding box', () => {
    const { board, cursors } = setup();
    const outside = board.pointOf([-1, 2]);
    const plain = board.pointOf([3, 3]);
    if (!outside || !plain) throw new Error('The board has no point for a square.');
    expect(board.hit(outside)).toMatchObject({ square: null, cell: [-1, 2], exitEdge: '0,2:west' });
    expect(board.hit(plain).exitEdge).toBeNull();
    board.setCursor([-1, 3]);
    expect(cursors.at(-1)).toMatchObject({ square: null, exitEdge: '0,3:west' });

    board.setField({
      width: 3,
      height: 1,
      origin: [0, 0],
      blocked: [],
      walls: [],
      exits: ['1,0:west'],
      seen: [
        [1, 0],
        [2, 0],
      ],
      derived: true,
    });
    const past = board.pointOf([0, 0]);
    if (!past) throw new Error('The board has no point for a square.');
    expect(board.hit(past)).toMatchObject({ square: [0, 0], cell: [0, 0], exitEdge: '1,0:west' });
  });
});

describe('asking for more choices', () => {
  function withHandlers() {
    const { board, canvas, handlers, clicks } = setup();
    const onContext = vi.fn();
    const onChoose = vi.fn(() => true);
    Object.assign(handlers, { onContext, onChoose });
    return {
      board,
      canvas,
      clicks,
      onContext,
      onChoose,
    };
  }

  it('opens the menu on Shift+F10 and on the menu key, from the keyboard cursor', () => {
    const { board, canvas, onContext } = withHandlers();
    canvas.focus();
    press(canvas, 'F10', { shiftKey: true });
    press(canvas, 'ContextMenu');
    expect(onContext).toHaveBeenCalledTimes(2);
    expect(onContext.mock.calls[0]?.[0]).toMatchObject({ keyboard: true, touch: false, tokenId: 'wren' });
    board.destroy();
  });

  it('opens no menu while the menu key is held', () => {
    const { board, canvas, onContext } = withHandlers();
    canvas.focus();
    expect(press(canvas, 'F10', { shiftKey: true, repeat: true })).toBe(true);
    expect(press(canvas, 'ContextMenu', { repeat: true })).toBe(true);
    expect(onContext).not.toHaveBeenCalled();
    board.destroy();
  });

  it('hands Space to the pick and keeps it from scrolling the page', () => {
    const { board, canvas, onChoose } = withHandlers();
    canvas.focus();
    expect(press(canvas, ' ')).toBe(true);
    expect(onChoose).toHaveBeenCalledOnce();
    board.destroy();
  });

  it('opens no menu for a right-click during which the turn passes, when the menu comes with the release', () => {
    const { board, canvas, onContext } = withHandlers();
    const rightClick = (during: () => void = () => undefined) => {
      for (const type of ['pointerdown', 'pointerup', 'contextmenu']) {
        const event = new MouseEvent(type, { clientX: 100, clientY: 100, bubbles: true, button: 2 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        Object.defineProperty(event, 'pointerType', { value: 'mouse' });
        canvas.dispatchEvent(event);
        if (type === 'pointerdown') during();
      }
    };
    rightClick(() => board.setTurn('wren'));
    expect(onContext).not.toHaveBeenCalled();
    rightClick();
    expect(onContext).toHaveBeenCalledOnce();
    board.destroy();
  });

  it('opens the menu on a right-click and does not count it as a click', () => {
    const { board, canvas, clicks, onContext } = withHandlers();
    const event = new MouseEvent('contextmenu', {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });
    canvas.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onContext).toHaveBeenCalledOnce();
    const down = new MouseEvent('pointerdown', { clientX: 100, clientY: 100, bubbles: true, button: 2 });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    Object.defineProperty(down, 'pointerType', { value: 'mouse' });
    canvas.dispatchEvent(down);
    pointer(canvas, 'pointerup', [100, 100]);
    expect(clicks).toEqual([]);
    board.destroy();
  });
});

describe('what the referee lens adds', () => {
  it('keeps showHp and unseen through a tokens update, and drops them when the update lacks them', () => {
    const { board } = setup();
    board.setTokens([
      token('orc', [3, 3], { side: 'monsters', hp: { current: 4, max: 4 }, showHp: true, unseen: true }),
    ]);
    expect(board['placed'].get('orc')).toMatchObject({ showHp: true, unseen: true });
    board.setTokens([token('orc', [3, 3], { side: 'monsters', hp: { current: 4, max: 4 } })]);
    expect(board['placed'].get('orc')?.showHp).toBeFalsy();
    expect(board['placed'].get('orc')?.unseen).toBeFalsy();
  });

  it('darkens the squares of a new field and stops when the next field has none', () => {
    const { board } = setup();
    board.setField(hall({ unseen: [[1, 1]] }));
    expect(board['unseen']).toEqual([[1, 1]]);
    board.setField(
      hall({
        unseen: [
          [1, 1],
          [2, 1],
        ],
      }),
    );
    expect(board['unseen']).toEqual([
      [1, 1],
      [2, 1],
    ]);
    board.setField(hall());
    expect(board['unseen']).toEqual([]);
  });
});

describe('the outdoor camera', () => {
  it('keeps a foe in view when its edge button gives the field its row back', () => {
    const canvas = sizedCanvas(390, 180);
    const board = new Board(canvas);
    board.setField(hall({ wilderness: true, width: 37, height: 25 }));
    board.frameOn([[5, 12]]);
    const resize = (height: number) => {
      Object.defineProperty(canvas, 'clientHeight', { value: height });
      observers.at(-1)?.resized();
    };
    resize(180);
    const east = () => board.pointOf([13, 12])?.[0] ?? Infinity;
    expect(east()).toBeGreaterThan(390);
    resize(140);
    expect(east()).toBeLessThan(390);
    resize(180);
    expect(east()).toBeLessThan(390);
    board.destroy();
  });

  it('frames a turn on a wide field and keeps a small field whole', () => {
    const board = new Board(sizedCanvas(390, 600));
    board.setField(hall({ wilderness: true, width: 37, height: 25 }));
    board.setTokens([token('Wren', [5, 12])]);
    board.setFollow(true);
    board.startTurn('Wren', 0, false);
    expect(board.whole).toBe(false);
    expect(board.pointOf([5, 12])?.[0]).toBeCloseTo(195);
    board.frameOn(
      [
        [5, 12],
        [0, 12],
      ],
      board.camera.scale,
    );
    expect(board.pointOf([0, 12])?.[0]).toBeGreaterThan(0);
    expect(board.pointOf([5, 12])?.[0]).toBeLessThan(390);
    board.setField(hall({ wilderness: true, width: 10, height: 14 }));
    board.startTurn('Wren', 0, false);
    expect(board.whole).toBe(true);
    board.destroy();
  });
});
