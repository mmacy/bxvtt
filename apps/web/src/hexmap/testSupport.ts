/** Stand-ins for what jsdom lacks, so that a test can run the map's code and read what it draws. */
import type { TravelView } from '@bxvtt/shared/bxapi';
import { vi } from 'vitest';
import crossing from './fixtures/travel-039.json';
import barrow from './fixtures/travel-041.json';
import lost from './fixtures/travel-098.json';
import kingsway from './fixtures/travel-236.json';
import owed from './fixtures/travel-102.json';
import found from './fixtures/travel-103.json';

/** Answers of bxapi 0.27.0, by the number of the request in the design's samples. */
export const TRAVEL = {
  crossing: crossing as TravelView,
  barrow: barrow as TravelView,
  lost: lost as TravelView,
  kingsway: kingsway as TravelView,
  owed: owed as TravelView,
  found: found as TravelView,
};

/** One call of a drawing method, with the styles it was made with. */
export interface Drawn {
  method: string;
  args: unknown[];
  fillStyle: unknown;
  strokeStyle: unknown;
  dash: readonly number[];
}

export interface RecordingContext {
  ctx: CanvasRenderingContext2D;
  drawn: Drawn[];
  /** Every text drawn, once for each time. */
  texts: () => string[];
}

/** A drawing context that keeps what is drawn with it. A letter is 6 pixels wide in every font. */
export function recordingContext(): RecordingContext {
  const drawn: Drawn[] = [];
  const styles: Record<string, unknown> = {};
  let dash: readonly number[] = [];
  const kept: { styles: Record<string, unknown>; dash: readonly number[] }[] = [];
  const ctx = new Proxy(styles, {
    get(target, name: string) {
      if (name in target) return target[name];
      if (name === 'measureText') return (text: string) => ({ width: text.length * 6 });
      return (...args: unknown[]) => {
        if (name === 'setLineDash') dash = args[0] as number[];
        if (name === 'save') kept.push({ styles: { ...styles }, dash });
        if (name === 'restore') {
          const last = kept.pop();
          Object.assign(styles, last?.styles);
          dash = last?.dash ?? [];
        }
        drawn.push({
          method: name,
          args,
          fillStyle: styles.fillStyle,
          strokeStyle: styles.strokeStyle,
          dash,
        });
      };
    },
    set(target, name: string, value: unknown) {
      target[name] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    drawn,
    texts: () => drawn.filter(({ method }) => method === 'fillText').map(({ args }) => String(args[0])),
  };
}

/** Gives every canvas a size and a recording context. The last canvas made has `context`. */
export function installCanvas(
  width = 628,
  height = 720,
): { context: () => RecordingContext; restore: () => void } {
  let last = recordingContext();
  const contexts = new WeakMap<HTMLCanvasElement, RecordingContext>();
  const spies = [
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const made = contexts.get(this) ?? recordingContext();
      contexts.set(this, made);
      last = made;
      return made.ctx;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext),
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
  ];
  return {
    context: () => last,
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

/** Points along a curve, close enough together that the curve goes no further than they do by a tenth of a pixel. */
const ALONG = Array.from({ length: 65 }, (_, i) => i / 64);

/**
 * The rectangle that an SVG path covers, without the width of its line. It reads the commands that the map's signs use: `M`,
 * `L`, `l`, `h`, `v`, `z`, `q`, `t`, and `a` with a circle, each with one or more sets of numbers.
 */
export function extentOf(d: string): [left: number, top: number, right: number, bottom: number] {
  let [x, y] = [0, 0];
  let [startX, startY] = [0, 0];
  /** The control point that a `t` mirrors. */
  let control: [number, number] | null = null;
  const seen: [number, number][] = [];
  const to = (nextX: number, nextY: number) => {
    [x, y] = [nextX, nextY];
    seen.push([x, y]);
  };
  const curve = (cx: number, cy: number, endX: number, endY: number) => {
    const [fromX, fromY] = [x, y];
    for (const t of ALONG)
      to(
        (1 - t) ** 2 * fromX + 2 * t * (1 - t) * cx + t ** 2 * endX,
        (1 - t) ** 2 * fromY + 2 * t * (1 - t) * cy + t ** 2 * endY,
      );
    control = [cx, cy];
  };
  const arc = (r: number, large: boolean, clockwise: boolean, endX: number, endY: number) => {
    const [halfX, halfY] = [(endX - x) / 2, (endY - y) / 2];
    const half = Math.hypot(halfX, halfY);
    const off = (Math.sqrt(Math.max(0, r * r - half * half)) / half) * (large === clockwise ? -1 : 1);
    const [cx, cy] = [x + halfX - off * halfY, y + halfY + off * halfX];
    const from = Math.atan2(y - cy, x - cx);
    let sweep = Math.atan2(endY - cy, endX - cx) - from;
    if (clockwise && sweep <= 0) sweep += 2 * Math.PI;
    if (!clockwise && sweep >= 0) sweep -= 2 * Math.PI;
    for (const t of ALONG) to(cx + r * Math.cos(from + t * sweep), cy + r * Math.sin(from + t * sweep));
  };
  const SIZES: Record<string, number> = { M: 2, L: 2, l: 2, h: 1, v: 1, q: 4, t: 2, a: 7, z: 0 };
  for (const [, command = '', rest = ''] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const numbers = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const size = SIZES[command];
    if (size === undefined || (size === 0 ? numbers.length > 0 : numbers.length % size !== 0))
      throw new Error(`The path has a command that this can't read: ${command}${rest}`);
    for (let i = 0; i === 0 || i < numbers.length; i += size || 1) {
      const [a = 0, b = 0, c = 0, e = 0, f = 0, g = 0, h = 0] = numbers.slice(i, i + size);
      const mirrored: [number, number] = control === null ? [x, y] : [2 * x - control[0], 2 * y - control[1]];
      control = null;
      if (command === 'M' && i === 0) [startX, startY] = [a, b];
      if (command === 'M' || command === 'L') to(a, b);
      else if (command === 'l') to(x + a, y + b);
      else if (command === 'h') to(x + a, y);
      else if (command === 'v') to(x, y + a);
      else if (command === 'z') to(startX, startY);
      else if (command === 'q') curve(x + a, y + b, x + c, y + e);
      else if (command === 't') curve(...mirrored, x + a, y + b);
      else arc(a, e === 1, f === 1, x + g, y + h);
    }
  }
  const xs = seen.map(([at]) => at);
  const ys = seen.map(([, at]) => at);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
