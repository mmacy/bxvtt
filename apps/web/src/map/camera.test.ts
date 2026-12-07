import { describe, expect, it } from 'vitest';
import {
  NO_INSET,
  VelocityTracker,
  centerWithInset,
  clampToBounds,
  fitBounds,
  growRect,
  inertiaDistance,
  insetForPanel,
  lerpCamera,
  panBy,
  rectsIntersect,
  screenToCell,
  screenToWorld,
  stepInertia,
  visibleWorld,
  worldToScreen,
  zoomAt,
} from './camera';

const viewport = { width: 800, height: 600 };
const camera = { x: 10, y: 5, zoom: 40 };

describe('transforms', () => {
  it('puts the camera centre in the middle of the screen', () => {
    expect(worldToScreen(camera, viewport, { x: 10, y: 5 })).toEqual({ x: 400, y: 300 });
    expect(worldToScreen(camera, viewport, { x: 11, y: 5 })).toEqual({ x: 440, y: 300 });
  });

  it('round-trips between screen and world', () => {
    const p = { x: 123.5, y: 456.25 };
    const back = worldToScreen(camera, viewport, screenToWorld(camera, viewport, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it('finds the cell under a screen point', () => {
    expect(screenToCell(camera, viewport, { x: 400, y: 300 })).toEqual({ x: 10, y: 5 });
    expect(screenToCell(camera, viewport, { x: 399, y: 299 })).toEqual({ x: 9, y: 4 });
  });

  it('reports the visible world rectangle', () => {
    expect(visibleWorld(camera, viewport)).toEqual({ minX: 0, minY: -2.5, maxX: 20, maxY: 12.5 });
  });
});

describe('pan and zoom', () => {
  it('moves the world with a drag', () => {
    const next = panBy(camera, 40, -80);
    expect(next).toEqual({ x: 9, y: 7, zoom: 40 });
  });

  it('keeps the world point under the pointer still while zooming', () => {
    const anchor = { x: 650, y: 120 };
    const before = screenToWorld(camera, viewport, anchor);
    const next = zoomAt(camera, viewport, anchor, 1.7);
    const after = screenToWorld(next, viewport, anchor);
    expect(next.zoom).toBeCloseTo(68);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('clamps zoom to the limits and still keeps the anchor', () => {
    const anchor = { x: 100, y: 100 };
    const next = zoomAt(camera, viewport, anchor, 100, { min: 5, max: 80 });
    expect(next.zoom).toBe(80);
    const a = screenToWorld(camera, viewport, anchor);
    const b = screenToWorld(next, viewport, anchor);
    expect(b.x).toBeCloseTo(a.x);
  });

  it('fits bounds with padding', () => {
    const fit = fitBounds({ minX: 0, minY: 0, maxX: 20, maxY: 10 }, viewport, 50);
    expect(fit).toEqual({ x: 10, y: 5, zoom: 35 });
  });

  it('keeps some content on screen', () => {
    const far = clampToBounds(
      { x: 500, y: -400, zoom: 40 },
      viewport,
      { minX: 0, minY: 0, maxX: 10, maxY: 10 },
      100,
    );
    const rect = visibleWorld(far, viewport);
    expect(rect.minX).toBeLessThanOrEqual(10 - 100 / 40 + 1e-9);
    expect(rect.maxY).toBeGreaterThanOrEqual(100 / 40 - 1e-9);
  });

  it('interpolates zoom geometrically', () => {
    const mid = lerpCamera({ x: 0, y: 0, zoom: 10 }, { x: 10, y: 0, zoom: 40 }, 0.5);
    expect(mid).toEqual({ x: 5, y: 0, zoom: 20 });
  });
});

describe('inertia', () => {
  it('measures release velocity over a short window and ignores a pointer that stopped', () => {
    const tracker = new VelocityTracker(90);
    tracker.add(0, 0, 0);
    tracker.add(10, 0, 16);
    tracker.add(20, 0, 32);
    expect(tracker.velocity(32).x).toBeCloseTo(0.625);
    expect(tracker.velocity(200)).toEqual({ x: 0, y: 0 });
  });

  it('travels the same distance whatever the frame rate', () => {
    const run = (dt: number) => {
      let v = { x: 2, y: 0 };
      let total = 0;
      for (let t = 0; t < 3000; t += dt) {
        const step = stepInertia(v, dt);
        total += step.dx;
        v = step.velocity;
      }
      return total;
    };
    expect(run(8)).toBeCloseTo(run(32), 0);
    expect(run(16)).toBeCloseTo(inertiaDistance({ x: 2, y: 0 }).x, 0);
  });
});

describe('the camera inset', () => {
  // A phone's stage and the scene panel at its normal maximum (mockup 02): 314 by 374 px, 12 px from the corner.
  const phone = { width: 338, height: 747 };
  const panel = { x: 12, y: 12, width: 314, height: 374 };
  const gap = 12;
  const bar = 56;

  it('says whether two rectangles share area, and not when they only touch', () => {
    const a = { x: 0, y: 0, width: 10, height: 10 };
    expect(rectsIntersect(a, { x: 9, y: 9, width: 5, height: 5 })).toBe(true);
    expect(rectsIntersect(a, { x: 10, y: 0, width: 5, height: 5 })).toBe(false);
    expect(rectsIntersect(a, { x: 0, y: 11, width: 5, height: 5 })).toBe(false);
    expect(growRect(a, 2)).toEqual({ x: -2, y: -2, width: 14, height: 14 });
  });

  it('leaves the party centred when no panel is open', () => {
    expect(insetForPanel(null, phone, 40, gap, bar)).toEqual(NO_INSET);
    expect(centerWithInset({ x: 5.5, y: 7.5 }, 40, phone, NO_INSET)).toEqual({ x: 5.5, y: 7.5 });
  });

  it('moves the party below a panel that covers the middle of the stage', () => {
    // The middle of the stage, y = 373, lies under the panel, which ends at y = 386.
    const inset = insetForPanel(panel, phone, 40, gap, bar);
    expect(inset).toEqual({ top: 12 + 374 + gap, bottom: bar });
    // The free part runs from y = 398 to y = 691, so its middle is at y = 544.5. The camera looks above the party
    // by the difference from the stage's middle, which puts the party lower on the screen.
    const camera = centerWithInset({ x: 5.5, y: 7.5 }, 40, phone, inset);
    expect(camera.x).toBe(5.5);
    expect(camera.y).toBeCloseTo(7.5 - (544.5 - 373.5) / 40, 5);
    const onScreen = worldToScreen({ ...camera, zoom: 40 }, phone, { x: 5.5, y: 7.5 });
    expect(onScreen.y).toBeCloseTo(544.5, 5);
    expect(onScreen.y - 20).toBeGreaterThan(panel.y + panel.height + gap);
    expect(onScreen.y + 20).toBeLessThan(phone.height - bar);
  });

  it('decides again at a larger zoom, where the same panel reaches the centred square', () => {
    // A panel that ends at y = 307 on a 703 px stage clears a 48 px square, whose top is at y = 327.5, but not a 93 px one.
    const stage = { width: 667, height: 703 };
    const short = { x: 12, y: 12, width: 380, height: 295 };
    expect(insetForPanel(short, stage, 48, gap, 50)).toEqual(NO_INSET);
    expect(insetForPanel(short, stage, 93, gap, 50)).toEqual({ top: 307 + gap, bottom: 50 });
  });

  it('puts the top of a square taller than the free part at the top of the free part', () => {
    const inset = { top: 300, bottom: 250 };
    // The free part is 150 px tall, so a 200 px square can't sit in its middle at y = 375.
    const camera = centerWithInset({ x: 5.5, y: 7.5 }, 200, phone, inset);
    const onScreen = worldToScreen({ ...camera, zoom: 200 }, phone, { x: 5.5, y: 7.5 });
    expect(onScreen.y - 100).toBeCloseTo(300, 5);
  });

  it('keeps the party centred while the panel stays clear of its square plus the gap', () => {
    // A panel that ends 100 px above the party's square, a short one at the top of a tall stage.
    const short = { x: 12, y: 12, width: 314, height: 200 };
    expect(insetForPanel(short, phone, 40, gap, bar)).toEqual(NO_INSET);
    // The square starts at y = 353.5. The panel grown by the gap reaches y = 353.5 exactly at a height of 330.5.
    expect(insetForPanel({ ...short, height: 329 }, phone, 40, gap, bar)).toEqual(NO_INSET);
    expect(insetForPanel({ ...short, height: 331 }, phone, 40, gap, bar)).not.toEqual(NO_INSET);
  });

  it('keeps the party centred beside a panel that is narrower than the stage', () => {
    // A 380 px panel on a 1007 px stage ends at x = 392. The party's square starts at x = 483.5.
    const wide = { width: 1007, height: 803 };
    const tallPanel = { x: 12, y: 12, width: 380, height: 562 };
    expect(insetForPanel(tallPanel, wide, 40, gap)).toEqual(NO_INSET);
    // At a 760 px window the stage is 708 px wide, and the square starts at x = 334: the panel covers it.
    const tablet = { width: 708, height: 803 };
    expect(insetForPanel({ x: 12, y: 12, width: 380, height: 402 }, tablet, 40, gap)).toEqual({
      top: 12 + 402 + gap,
      bottom: 0,
    });
  });

  it('decides from the square at the centre, so the answer does not flip once the party has moved clear', () => {
    const first = insetForPanel(panel, phone, 40, gap, bar);
    const again = insetForPanel(panel, phone, 40, gap, bar);
    expect(again).toEqual(first);
  });

  it('grows the party’s square with the zoom', () => {
    // At 40 px a square, the square starts 12 px or more clear of the panel's gap. At 160 px it doesn't.
    const edge = { x: 12, y: 12, width: 314, height: 320 };
    expect(insetForPanel(edge, phone, 40, gap)).toEqual(NO_INSET);
    expect(insetForPanel(edge, phone, 160, gap)).not.toEqual(NO_INSET);
  });
});
