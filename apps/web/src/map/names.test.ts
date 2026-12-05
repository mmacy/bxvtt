import { describe, expect, it } from 'vitest';
import { cellKey } from './geometry';
import { fixture, fixtureLevel } from './fixtures/fixtures';
import { fromLevelSpec } from './model';
import { fitLevel, heightForZoom, nameSpotInside, rectInsideCells, zoomForNames } from './names';
import { Scene } from './scene';

const level = fromLevelSpec(fixtureLevel(fixture('showcase-explored'), 'vault', 1), { dungeonId: 'vault' });
/** Every character is 6 pixels wide at 10 pixels, and scales with the size. */
const measure = (text: string, px: number) => text.length * px * 0.6;

describe('rectInsideCells', () => {
  const square = new Set([cellKey(0, 0), cellKey(1, 0), cellKey(0, 1), cellKey(1, 1)]);

  it('accepts a rectangle on the cells, edges included, and refuses one that spills over', () => {
    expect(rectInsideCells(square, { x: 1, y: 1 }, 2, 2)).toBe(true);
    expect(rectInsideCells(square, { x: 1, y: 1 }, 2.2, 1)).toBe(false);
    expect(rectInsideCells(square, { x: 1.5, y: 0.5 }, 1, 1)).toBe(true);
  });

  it('refuses a rectangle over a missing cell of an L shape', () => {
    const ell = new Set([cellKey(0, 0), cellKey(1, 0), cellKey(0, 1)]);
    expect(rectInsideCells(ell, { x: 1, y: 1 }, 1.5, 1.5)).toBe(false);
    expect(rectInsideCells(ell, { x: 1, y: 0.5 }, 2, 1)).toBe(true);
  });
});

describe('zoomForNames', () => {
  const scene = new Scene(level);

  it('finds the smallest zoom at which every name fits inside its room', () => {
    const zoom = zoomForNames(scene, measure, 11);
    const fitsAt = (z: number) =>
      level.areas.every(
        (area) =>
          nameSpotInside(
            area,
            [area.anchor, ...(scene.labelSpots.get(area.id) ?? [])],
            measure(area.name, 11),
            11,
            z,
          ) !== null,
      );
    expect(fitsAt(zoom)).toBe(true);
    expect(fitsAt(zoom - 0.5)).toBe(false);
  });

  it('needs a closer zoom for a larger smallest size', () => {
    expect(zoomForNames(scene, measure, 14)).toBeGreaterThan(zoomForNames(scene, measure, 11));
  });
});

describe('heightForZoom', () => {
  it('gives the shortest frame height at which the view fits the level at the zoom', () => {
    for (const zoom of [8, 12, 20]) {
      const height = heightForZoom(level, 2000, zoom);
      expect(fitLevel(level.bounds, { width: 2000, height }).zoom).toBeGreaterThanOrEqual(zoom - 1e-6);
      expect(fitLevel(level.bounds, { width: 2000, height: height - 2 }).zoom).toBeLessThan(zoom);
    }
  });

  it('stops growing where the width limits the fit', () => {
    expect(heightForZoom(level, 300, 40)).toBe(heightForZoom(level, 300, 30));
  });
});
