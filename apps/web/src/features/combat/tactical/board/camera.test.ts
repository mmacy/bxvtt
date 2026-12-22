import { describe, expect, it } from 'vitest';
import {
  feetOf,
  fitCamera,
  frameCamera,
  revealCamera,
  seesSquares,
  squareCentre,
  worldSize,
  zoomCamera,
} from './camera';
import { FIT_SCALE, MAX_SCALE, MIN_SCALE, REACH, TILE_H, TILE_W } from './metrics';

const field = { width: 20, height: 10, origin: [0, 0] as const };
const view = { width: 960, height: 600 };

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
    expect(
      seesSquares(
        camera,
        field,
        view,
        [
          [0, 0],
          [19, 9],
        ],
        0,
      ),
    ).toBe(true);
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

describe('seeing squares', () => {
  const camera = { scale: 1, x: 0, y: 0 };

  it('needs the margin around each square to be in view', () => {
    const edge = [0, 0] as const;
    expect(seesSquares(camera, field, view, [edge], 0)).toBe(true);
    expect(seesSquares(camera, field, view, [edge], 1)).toBe(false);
    expect(seesSquares(camera, field, view, [[3, 3]], 1)).toBe(true);
  });

  it('counts squares from the battlefield origin', () => {
    const offset = { ...field, origin: [100, 100] as const };
    expect(seesSquares(camera, offset, view, [[103, 103]], 1)).toBe(true);
    expect(seesSquares(camera, offset, view, [[3, 3]], 1)).toBe(false);
  });
});

describe('revealing a square', () => {
  it('leaves the camera alone when the square is well in view', () => {
    const camera = { scale: 1, x: 0, y: 0 };
    expect(revealCamera(camera, field, view, [10, 5])).toBe(camera);
  });

  it('brings a square that is off the screen to the middle of it', () => {
    const camera = { scale: 1, x: 0, y: 0 };
    const next = revealCamera(camera, field, { width: 200, height: 200 }, [15, 8]);
    const [fx, fy] = feetOf([15, 8], [0, 0]);
    expect(fx * next.scale + next.x).toBeCloseTo(100);
    expect(fy * next.scale + next.y).toBeCloseTo(100);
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
