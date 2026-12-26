/**
 * Stand-ins for what jsdom lacks, so a test can run the board's code without a real canvas: drawing contexts that
 * accept every call, an `OffscreenCanvas`, and a figure picture. Tests of the board's logic don't read what it draws.
 */
import { vi } from 'vitest';
import type { BoardField, BoardToken, Sprite, Square } from './types';

/** A drawing context that accepts every call and does nothing. */
export function fakeContext(): Record<string, unknown> {
  const calls: Record<string, unknown> = {};
  return new Proxy(calls, {
    get(target, name: string) {
      if (name === 'then') return undefined;
      target[name] ??= () => ({ addColorStop: () => undefined, data: [0, 0, 0, 255] });
      return target[name];
    },
    set(target, name: string, value: unknown) {
      target[name] = value;
      return true;
    },
  });
}

class FakeOffscreenCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext(): Record<string, unknown> {
    return fakeContext();
  }
}

/** Replace the canvas APIs the board uses. Call the returned function to put the real ones back. */
export function installCanvas(): () => void {
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  const spy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => fakeContext() as unknown as CanvasRenderingContext2D);
  return () => {
    spy.mockRestore();
    vi.unstubAllGlobals();
  };
}

/** A canvas in the page with a size, as the layout would give it. */
export function sizedCanvas(width = 800, height = 600): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(canvas, 'clientHeight', { value: height, configurable: true });
  canvas.tabIndex = 0;
  document.body.appendChild(canvas);
  return canvas;
}

/** A figure picture of the size of the art's sprites. */
export function fakeSprite(): Sprite {
  const picture = () => new FakeOffscreenCanvas(18, 24) as unknown as OffscreenCanvas;
  return { figure: picture(), dim: picture(), flash: picture(), top: 3 };
}

export function token(id: string, square: Square, extra: Partial<BoardToken> = {}): BoardToken {
  return { id, square, side: 'party', sprite: fakeSprite(), ...extra };
}

/** A hall 8 squares wide and 6 tall, with an exit behind each side. */
export function hall(extra: Partial<BoardField> = {}): BoardField {
  return {
    width: 8,
    height: 6,
    origin: [0, 0],
    blocked: [],
    walls: [],
    exits: ['0,2:west', '8,2:west', '0,3:west', '8,3:west'],
    ...extra,
  };
}
