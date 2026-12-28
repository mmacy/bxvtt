import { describe, expect, it } from 'vitest';
import { screenToWorld, worldToScreen } from '@/map/camera';
import { centreOf } from './geometry';
import {
  around,
  bringIn,
  clearOf,
  fitSheet,
  NOTHING_COVERED,
  openingView,
  sheetBounds,
  zoomLimits,
} from './view';

const VALE = { width: 8, height: 6 };
const LARGE = { width: 30, height: 20 };
const STAGE = { width: 628, height: 720 };
const PHONE = { width: 390, height: 640 };

describe('the view', () => {
  it('fits an 8 by 6 map with hexes near 88 pixels on the stage and near 54 on a phone', () => {
    expect(openingView(VALE, '0202', STAGE, 32).zoom).toBeCloseTo(88, -1);
    const phone = openingView(VALE, '0202', PHONE, 20).zoom;
    expect(phone).toBeGreaterThan(50);
    expect(phone).toBeLessThan(56);
  });

  it('opens a large map at 44 pixels with the party in the middle, and can still show all of it', () => {
    const camera = openingView(LARGE, '1510', STAGE, 32);
    expect(camera.zoom).toBe(44);
    const party = worldToScreen(camera, STAGE, centreOf('1510'));
    expect(party.x).toBeCloseTo(STAGE.width / 2);
    expect(party.y).toBeCloseTo(STAGE.height / 2);
    const whole = fitSheet(LARGE, STAGE, 32);
    expect(whole.zoom).toBeLessThan(44);
    expect(zoomLimits(LARGE, STAGE, 32)).toEqual({ min: whole.zoom, max: 220 });
    const { minX, maxX } = sheetBounds(LARGE);
    expect(screenToWorld(whole, STAGE, { x: 0, y: 0 }).x).toBeLessThan(minX);
    expect(screenToWorld(whole, STAGE, { x: STAGE.width, y: 0 }).x).toBeGreaterThan(maxX);
  });

  it('fits the part of the stage that a card leaves free', () => {
    const inset = { ...NOTHING_COVERED, top: 200 };
    const camera = fitSheet(VALE, PHONE, 20, inset);
    const { minY, maxY } = sheetBounds(VALE);
    expect(worldToScreen(camera, PHONE, { x: 0, y: minY }).y).toBeGreaterThanOrEqual(220);
    expect(worldToScreen(camera, PHONE, { x: 0, y: maxY }).y).toBeLessThanOrEqual(PHONE.height - 20);
  });

  it("brings the party's hex and its neighbours in, and moves nothing that is in already", () => {
    const camera = openingView(LARGE, '0505', STAGE, 32);
    expect(bringIn(around('0505', true), camera, STAGE)).toBeNull();
    const moved = bringIn(around('1505', true), camera, STAGE);
    expect(moved).not.toBeNull();
    if (moved === null) return;
    const { maxX } = around('1505', true);
    expect(worldToScreen(moved, STAGE, { x: maxX, y: 0 }).x).toBeLessThanOrEqual(STAGE.width + 0.01);
    expect(moved.y).toBeCloseTo(camera.y);
  });

  it('moves the party the least that takes it out from under a card in the corner', () => {
    const card = { width: 360, height: 200 };
    const camera = fitSheet(VALE, STAGE, 32);
    const at = (hex: string, view: typeof camera) => {
      const { minX, minY, maxX, maxY } = around(hex, false);
      const start = worldToScreen(view, STAGE, { x: minX, y: minY });
      const end = worldToScreen(view, STAGE, { x: maxX, y: maxY });
      return { left: start.x, top: start.y, right: end.x, bottom: end.y };
    };
    // The card doesn't reach the middle of the map.
    expect(clearOf(around('0305', false), camera, STAGE, card)).toBeNull();
    const before = at('0801', camera);
    expect(before.right).toBeGreaterThan(STAGE.width - card.width);
    expect(before.top).toBeLessThan(card.height);
    const moved = clearOf(around('0801', false), camera, STAGE, card);
    if (moved === null) throw new Error('The view stayed under the card.');
    const after = at('0801', moved);
    expect(after.right <= STAGE.width - card.width + 0.01 || after.top >= card.height - 0.01).toBe(true);
    expect(after.left).toBeGreaterThanOrEqual(0);
    expect(after.bottom).toBeLessThanOrEqual(STAGE.height);
  });
});
