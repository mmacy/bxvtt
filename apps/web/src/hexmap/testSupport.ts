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
