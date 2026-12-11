import { describe, expect, it } from 'vitest';
import { hitTest, tokenBox, type Boxed } from './hit';
import { feetOf } from './camera';
import { TILE_H, TILE_W } from './metrics';

const camera = { scale: 2, x: 30, y: 40 };
const field = { width: 10, height: 8, origin: [100, 200] as const };

const figure = (id: string, square: [number, number], extra: Partial<Boxed> = {}): Boxed => ({
  id,
  pos: square,
  size: 1,
  offset: [0, 0],
  sprite: { figure: { width: 18, height: 24 }, top: 3 },
  ...extra,
});

/** The point of the canvas over a point of the art. */
const screen = (world: readonly [number, number]): [number, number] => [
  world[0] * camera.scale + camera.x,
  world[1] * camera.scale + camera.y,
];

describe('the square under a point', () => {
  it('is the battlefield square there, numbered from the origin', () => {
    const hit = hitTest(screen([TILE_W * 2.5, TILE_H * 3.5]), camera, field, []);
    expect(hit.square).toEqual([102, 203]);
    expect(hit.cell).toEqual([102, 203]);
    expect(hit.tokenId).toBeNull();
  });

  it('has a cell but no square past the edge, which tells a click past an exit from a click on nothing', () => {
    const west = hitTest(screen([-TILE_W / 2, TILE_H * 2.5]), camera, field, []);
    expect(west.square).toBeNull();
    expect(west.cell).toEqual([99, 202]);
    const south = hitTest(screen([TILE_W * 1.5, TILE_H * 8.5]), camera, field, []);
    expect(south.square).toBeNull();
    expect(south.cell).toEqual([101, 208]);
  });

  it('takes the edges as belonging to the next square', () => {
    expect(hitTest(screen([TILE_W, 0]), camera, field, []).square).toEqual([101, 200]);
    expect(hitTest(screen([TILE_W - 0.01, TILE_H - 0.01]), camera, field, []).square).toEqual([100, 200]);
  });
});

describe('the figure under a point', () => {
  it('is the figure whose picture the point is on', () => {
    const goblin = figure('goblin', [102, 203]);
    const box = tokenBox(goblin, field.origin);
    const middle = screen([box.x + box.w / 2, (box.head + box.feetY) / 2]);
    expect(hitTest(middle, camera, field, [goblin]).tokenId).toBe('goblin');
  });

  it('misses a point above the head or beside the figure', () => {
    const goblin = figure('goblin', [102, 203]);
    const box = tokenBox(goblin, field.origin);
    expect(hitTest(screen([box.x + box.w / 2, box.head - 2]), camera, field, [goblin]).tokenId).toBeNull();
    expect(hitTest(screen([box.x - 2, box.head + 5]), camera, field, [goblin]).tokenId).toBeNull();
  });

  it('picks the figure nearer the viewer where two overlap', () => {
    const behind = figure('behind', [102, 203]);
    const front = figure('front', [102, 204]);
    // A point on the head of the figure in front is also on the feet of the one behind it.
    const frontBox = tokenBox(front, field.origin);
    const point = screen([frontBox.x + frontBox.w / 2, frontBox.head + 1]);
    const [behindFeetX, behindFeetY] = feetOf(behind.pos, field.origin);
    expect(point[1]).toBeLessThan(screen([behindFeetX, behindFeetY + 3])[1] + 100);
    expect(hitTest(point, camera, field, [behind, front]).tokenId).toBe('front');
    expect(hitTest(point, camera, field, [front, behind]).tokenId).toBe('front');
  });

  it('draws a larger figure larger, with its feet on the same square', () => {
    const small = tokenBox(figure('a', [100, 200]), field.origin);
    const large = tokenBox(figure('b', [100, 200], { size: 1.5 }), field.origin);
    expect(large.w).toBeCloseTo(small.w * 1.5);
    expect(large.feetY).toBe(small.feetY);
    expect(large.head).toBeLessThan(small.head);
  });

  it('moves the box with the figure while it walks between squares', () => {
    const still = tokenBox(figure('a', [100, 200]), field.origin);
    const walking = tokenBox(figure('a', [100, 200], { pos: [100.5, 200] }), field.origin);
    expect(walking.x - still.x).toBeCloseTo(TILE_W / 2);
  });
});
