import { describe, expect, it } from 'vitest';
import {
  betweenCameras,
  centreCamera,
  fitCamera,
  frameCamera,
  showCamera,
  squareCentre,
  worldSize,
  zoomCamera,
  type Camera,
} from './camera';
import { FIT_SCALE, MAX_SCALE, MIN_SCALE, REACH, TILE_H, TILE_W } from './metrics';

const field = { width: 20, height: 10, origin: [0, 0] as const };
const view = { width: 960, height: 600 };

/** Where a square is on the canvas. */
function boxOf({ scale, x, y }: Camera, [column, row]: readonly [number, number]) {
  const [left, top] = [column * TILE_W * scale + x, row * TILE_H * scale + y];
  return { left, top, right: left + TILE_W * scale, bottom: top + TILE_H * scale };
}

describe('fitting the whole battlefield', () => {
  it('shows all of the scenery, centred, at the largest scale that fits', () => {
    const world = worldSize(field);
    const camera = fitCamera(field, view);
    expect(camera.scale).toBeCloseTo(Math.min(view.width / world.width, view.height / world.height));
    // The scenery's left edge and right edge are the same distance from the sides of the canvas.
    const left = camera.x - REACH.left * camera.scale;
    const right = view.width - (left + world.width * camera.scale);
    expect(left).toBeCloseTo(right);
    expect(left).toBeGreaterThanOrEqual(0);
  });

  it('leaves out what covers the right edge, and centres the scenery in the rest', () => {
    const world = worldSize(field);
    const camera = fitCamera(field, { ...view, covered: 160 });
    const left = camera.x - REACH.left * camera.scale;
    const right = left + world.width * camera.scale;
    expect(right).toBeLessThanOrEqual(view.width - 160);
    expect(left).toBeCloseTo(view.width - 160 - right);
  });

  it('draws a small battlefield no larger than the fit limit', () => {
    expect(fitCamera({ width: 2, height: 2, origin: [0, 0] }, { width: 4000, height: 3000 }).scale).toBe(
      FIT_SCALE,
    );
  });

  it('draws a huge battlefield no smaller than the minimum scale', () => {
    expect(fitCamera({ width: 96, height: 96, origin: [0, 0] }, { width: 300, height: 200 }).scale).toBe(
      MIN_SCALE,
    );
  });
});

describe('framing a group of squares', () => {
  it('closes in on the squares, no nearer than the limit it is given', () => {
    const near = frameCamera(field, view, [[5, 5]], 3);
    expect(near.scale).toBe(3);
    expect(frameCamera(field, view, [[5, 5]], 2).scale).toBe(2);
  });

  it('keeps the squares in the middle of the canvas', () => {
    const camera = frameCamera(
      field,
      view,
      [
        [4, 4],
        [5, 4],
      ],
      3,
    );
    const middleX = (5 * TILE_W + camera.x / camera.scale) * camera.scale;
    expect(middleX).toBeCloseTo(view.width / 2, 0);
  });

  it('never shows less than the whole battlefield when the squares are far apart', () => {
    const camera = frameCamera(
      field,
      view,
      [
        [0, 0],
        [19, 9],
      ],
      3,
    );
    expect(camera.scale).toBeLessThanOrEqual(Math.max(fitCamera(field, view).scale, 1));
    expect(boxOf(camera, [0, 0]).left).toBeGreaterThanOrEqual(0);
    expect(boxOf(camera, [19, 9]).right).toBeLessThanOrEqual(view.width);
  });
});

describe('zooming', () => {
  const start = { scale: 2, x: 100, y: 50 };

  it('keeps the point it zooms about where it is', () => {
    const centre = [400, 300] as const;
    const next = zoomCamera(start, 1.5, centre);
    const world = [(centre[0] - start.x) / start.scale, (centre[1] - start.y) / start.scale];
    expect(world[0]! * next.scale + next.x).toBeCloseTo(centre[0]);
    expect(world[1]! * next.scale + next.y).toBeCloseTo(centre[1]);
  });

  it('stops at the largest and smallest scales', () => {
    expect(zoomCamera(start, 100, [0, 0]).scale).toBe(MAX_SCALE);
    expect(zoomCamera(start, 0.001, [0, 0]).scale).toBe(MIN_SCALE);
  });

  it('does not move the view when a zoom is at its limit', () => {
    const atLimit = { scale: MAX_SCALE, x: 10, y: 20 };
    expect(zoomCamera(atLimit, 2, [300, 300])).toEqual(atLimit);
  });
});

describe('showing a square in the close view', () => {
  // A square is 48 pixels wide, so 10 by 8 squares show of a field of 40 by 30.
  const nave = { width: 40, height: 30, origin: [0, 0] as const };
  const close = { width: 480, height: 384 };
  const start = centreCamera(nave, close, [20, 15], 2);

  it('moves nothing when the square is at least the margin inside every edge', () => {
    expect(showCamera(start, nave, close, [21, 16], 2)).toBe(start);
  });

  it('pans by the smallest distance that leaves the margin, at the same scale', () => {
    const next = showCamera(start, nave, close, [28, 15], 2);
    expect(next.scale).toBe(2);
    expect(next.y).toBe(start.y);
    expect(boxOf(next, [28, 15]).right).toBeCloseTo(480 - 2 * 48);
    const back = showCamera(next, nave, close, [20, 5], 2);
    expect(boxOf(back, [20, 5]).top).toBeCloseTo(2 * 48);
  });

  it('takes a margin of no more than a third of the shorter side', () => {
    const next = showCamera(start, nave, close, [28, 15], 4);
    expect(boxOf(next, [28, 15]).right).toBeCloseTo(480 - 384 / 3);
  });

  it('counts the margin from what nothing covers', () => {
    const covered = { ...close, covered: 48, coveredBottom: 96 };
    const next = showCamera(start, nave, covered, [28, 25], 1);
    expect(boxOf(next, [28, 25]).right).toBeCloseTo(480 - 48 - 48);
    expect(boxOf(next, [28, 25]).bottom).toBeCloseTo(384 - 96 - 48);
  });

  it("stops at the battlefield's edge", () => {
    const corner = showCamera(start, nave, close, [0, 0], 2);
    expect(corner.x).toBeCloseTo(REACH.left * 2);
    expect(corner.y).toBeCloseTo(REACH.top * 2);
    expect(showCamera(corner, nave, close, [1, 1], 4)).toBe(corner);
  });

  it('goes past the edge for a square beyond an exit', () => {
    const corner = showCamera(start, nave, close, [0, 10], 2);
    expect(boxOf(showCamera(corner, nave, close, [-1, 10], 2), [-1, 10]).left).toBeCloseTo(0);
  });

  it('never moves along an axis that shows all of the battlefield', () => {
    const corridor = { width: 5, height: 30, origin: [0, 0] as const };
    const camera = centreCamera(corridor, close, [2, 15], 2, { within: true });
    expect(showCamera(camera, corridor, close, [0, 15], 4)).toBe(camera);
    expect(showCamera(camera, corridor, close, [4, 25], 4).x).toBe(camera.x);
  });

  it('counts squares from the battlefield origin', () => {
    const offset = { ...nave, origin: [100, 100] as const };
    expect(showCamera(start, offset, close, [121, 116], 2)).toBe(start);
  });
});

describe('centring on a square', () => {
  const nave = { width: 40, height: 30, origin: [0, 0] as const };

  it('puts the square in the middle, wherever it is', () => {
    const box = boxOf(centreCamera(nave, view, [0, 0], 2), [0, 0]);
    expect((box.left + box.right) / 2).toBeCloseTo(view.width / 2);
    expect((box.top + box.bottom) / 2).toBeCloseTo(view.height / 2);
  });

  it("stays within the battlefield's edge when asked", () => {
    const camera = centreCamera(nave, view, [0, 0], 2, { within: true });
    expect(camera).toEqual({ scale: 2, x: REACH.left * 2, y: REACH.top * 2 });
  });
});

describe('a camera on its way to another', () => {
  it('starts at one and ends at the other', () => {
    const [from, to] = [fitCamera(field, view), centreCamera(field, view, [3, 3], 4)];
    const ends = [betweenCameras(from, to, 0, view), betweenCameras(from, to, 1, view)];
    for (const [index, camera] of [from, to].entries()) {
      expect(ends[index]?.scale).toBeCloseTo(camera.scale);
      expect(ends[index]?.x).toBeCloseTo(camera.x);
      expect(ends[index]?.y).toBeCloseTo(camera.y);
    }
  });
});

describe('the point over a square', () => {
  it('is the middle of the square', () => {
    const camera = { scale: 2, x: 10, y: 20 };
    expect(squareCentre(camera, { ...field, origin: [4, 4] }, [5, 6])).toEqual([
      1.5 * TILE_W * 2 + 10,
      2.5 * TILE_H * 2 + 20,
    ]);
  });
});
