import { act, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture, fixtureLevel } from './fixtures/fixtures';
import { LevelView, type LevelViewHandle } from './LevelView';
import { fromLevelSpec, type Bounds, type LevelMap } from './model';

const vault1 = fixtureLevel(fixture('showcase-explored'), 'vault', 1);
const vault2 = fixtureLevel(fixture('showcase-level2'), 'vault', 2);
const level1 = fromLevelSpec(vault1, { dungeonId: 'vault' });
// Two rolled dungeons share their ids, so their first levels share a key: `dungeon:1`.
const rollA = fromLevelSpec(vault1, { dungeonId: 'dungeon' });
const rollB = fromLevelSpec({ ...vault2, number: 1 }, { dungeonId: 'dungeon' });

/** The map's frame in these tests, in CSS pixels. */
const FRAME = { width: 600, height: 280 };

/** The camera, read back from the outline's transform: `translate(w/2 - x*z, h/2 - y*z) scale(z)`. */
function cameraOf(container: HTMLElement) {
  const transform = container.querySelector('svg g')?.getAttribute('transform') ?? '';
  const match = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(transform);
  if (!match) throw new Error(`No transform: ${transform}`);
  const [tx, ty, zoom] = match.slice(1).map(Number) as [number, number, number];
  return { x: (FRAME.width / 2 - tx) / zoom, y: (FRAME.height / 2 - ty) / zoom, zoom };
}

/** Whether the camera shows all of `bounds` in the frame. */
function shows(camera: { x: number; y: number; zoom: number }, bounds: Bounds): boolean {
  const halfW = FRAME.width / 2 / camera.zoom;
  const halfH = FRAME.height / 2 / camera.zoom;
  return (
    camera.x - halfW <= bounds.minX &&
    camera.x + halfW >= bounds.maxX &&
    camera.y - halfH <= bounds.minY &&
    camera.y + halfH >= bounds.maxY
  );
}

const view = (map: LevelMap, extra: object = {}) => (
  <LevelView
    map={map}
    ariaLabel="Map of level 1"
    nameMinPx={11}
    outlinedAreaId={null}
    reducedMotion
    {...extra}
  />
);

beforeEach(() => {
  // jsdom lays nothing out, so give every element the map's frame size.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, ...FRAME }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the static level map', () => {
  it('is a focusable map with its accessible name, no party status, and help for a level nobody explored', () => {
    render(view(level1));
    const canvas = screen.getByRole('application', { name: 'Map of level 1' });
    expect(canvas).toHaveAttribute('tabindex', '0');
    expect(canvas).toHaveAccessibleDescription(/Zero fits the map\.$/);
    expect(screen.queryByText(/The party/)).toBeNull();
    expect(screen.queryByText(/Wandering monsters/)).toBeNull();
  });

  it('fits a new dungeon afresh when it has the same ids as the last one', () => {
    expect(rollA.key).toBe(rollB.key);
    const ref = createRef<LevelViewHandle>();
    const { container, rerender } = render(view(rollA, { ref }));
    expect(shows(cameraOf(container), rollA.bounds)).toBe(true);
    // The referee zooms in on a room, then rolls again.
    const room = rollA.areas[0];
    if (!room) throw new Error('No room.');
    rerender(view(rollA, { ref, centre: { areaId: room.id, count: 1 } }));
    for (let presses = 0; presses < 4; presses += 1) act(() => ref.current?.zoomIn());
    expect(shows(cameraOf(container), rollA.bounds)).toBe(false);
    rerender(view(rollB, { ref }));
    expect(shows(cameraOf(container), rollB.bounds)).toBe(true);
  });

  it('outlines the chosen area and draws nothing for none', () => {
    const area = level1.areas[1];
    if (!area) throw new Error('No area.');
    const { container, rerender } = render(view(level1, { outlinedAreaId: area.id }));
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-outlined-area', area.id);
    expect(svg?.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
    rerender(view(level1));
    expect(container.querySelector('svg path')).toBeNull();
  });

  it('centres on an area at its label, and again when the count rises', () => {
    const [first, second] = level1.areas;
    if (!first || !second) throw new Error('No areas.');
    const { container, rerender } = render(view(level1, { centre: { areaId: first.id, count: 1 } }));
    expect(cameraOf(container).x).toBeCloseTo(first.anchor.x);
    expect(cameraOf(container).y).toBeCloseTo(first.anchor.y);
    rerender(view(level1, { centre: { areaId: second.id, count: 2 } }));
    expect(cameraOf(container).x).toBeCloseTo(second.anchor.x);
    rerender(view(level1, { centre: { areaId: first.id, count: 3 } }));
    expect(cameraOf(container).y).toBeCloseTo(first.anchor.y);
  });
});
