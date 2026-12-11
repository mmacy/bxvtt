import { describe, expect, it } from 'vitest';
import { drawUnseenMark, drawUnseenShade } from './lens';
import { TILE_H, TILE_W } from './metrics';

/** A context that records each filled rectangle with the fill colour it had. */
function recorder() {
  const rects: { x: number; y: number; w: number; h: number; fill: string }[] = [];
  const context = {
    fillStyle: '',
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, fill: this.fillStyle });
    },
  };
  return { context: context as unknown as OffscreenCanvasRenderingContext2D, rects };
}

describe('drawUnseenShade', () => {
  it('darkens each unseen square, counted from the battlefield origin', () => {
    const { context, rects } = recorder();
    drawUnseenShade(
      context,
      [10, 20],
      [
        [10, 20],
        [12, 21],
      ],
    );
    expect(rects.map(({ x, y, w, h }) => [x, y, w, h])).toEqual([
      [0, 0, TILE_W, TILE_H],
      [2 * TILE_W, TILE_H, TILE_W, TILE_H],
    ]);
  });

  it('draws nothing when the party has seen everything', () => {
    const { context, rects } = recorder();
    drawUnseenShade(context, [0, 0], []);
    expect(rects).toEqual([]);
  });
});

describe('drawUnseenMark', () => {
  it('draws an eye with a red slash, inside a 9 by 7 box at the point given', () => {
    const { context, rects } = recorder();
    drawUnseenMark(context, 30, 40);
    expect(rects.length).toBeGreaterThan(20);
    expect(rects.some((rect) => rect.fill === '#ff6b61')).toBe(true);
    expect(
      rects.every((rect) => rect.x >= 29 && rect.x + rect.w <= 40 && rect.y >= 40 && rect.y + rect.h <= 47),
    ).toBe(true);
  });
});
