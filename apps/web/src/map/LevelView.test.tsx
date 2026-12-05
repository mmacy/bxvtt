import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { visibleWorld } from './camera';
import { fixture, fixtureLevel } from './fixtures/fixtures';
import { LevelView } from './LevelView';
import { fromLevelSpec, type Bounds } from './model';
import { MapRenderer } from './render/renderer';

const explored = fixture('showcase-explored');
const level1 = fromLevelSpec(fixtureLevel(explored, 'vault', 1), { dungeonId: 'vault' });
const level2 = fromLevelSpec(fixtureLevel(fixture('showcase-level2'), 'vault', 2), { dungeonId: 'vault' });

function contains(outer: Bounds, inner: Bounds): boolean {
  return (
    outer.minX <= inner.minX &&
    outer.minY <= inner.minY &&
    outer.maxX >= inner.maxX &&
    outer.maxY >= inner.maxY
  );
}

/** The camera's centre, read back from the outline's transform: `translate(w/2 - x*z, h/2 - y*z) scale(z)`. */
function centreOf(container: HTMLElement, viewport: { width: number; height: number }) {
  const transform = container.querySelector('svg g')?.getAttribute('transform') ?? '';
  const match = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(transform);
  if (!match) throw new Error(`No transform: ${transform}`);
  const [tx, ty, zoom] = match.slice(1).map(Number) as [number, number, number];
  return { x: (viewport.width / 2 - tx) / zoom, y: (viewport.height / 2 - ty) / zoom };
}

let renderer: MapRenderer | null = null;
afterEach(() => {
  renderer?.destroy();
  renderer = null;
});

describe('the static level map', () => {
  it('fits the whole level to its frame, and refits when the level changes', () => {
    const canvas = document.createElement('canvas');
    renderer = new MapRenderer(canvas);
    renderer.resize(600, 280, 1);
    renderer.setMap(level1);
    expect(contains(visibleWorld(renderer.getCamera(), renderer.getViewport()), level1.bounds)).toBe(true);
    renderer.setCamera({ x: 0, y: 0, zoom: 100 });
    renderer.setMap(level2);
    expect(contains(visibleWorld(renderer.getCamera(), renderer.getViewport()), level2.bounds)).toBe(true);
  });

  it('is a focusable map with its accessible name and no party status', () => {
    render(<LevelView map={level1} ariaLabel="Map of level 1" outlinedAreaId={null} />);
    expect(screen.getByRole('application', { name: 'Map of level 1' })).toHaveAttribute('tabindex', '0');
    expect(screen.queryByText(/The party/)).toBeNull();
    expect(screen.queryByText(/Wandering monsters/)).toBeNull();
  });

  it('outlines the chosen area and draws nothing for none', () => {
    const area = level1.areas[1];
    if (!area) throw new Error('No area.');
    const { container, rerender } = render(
      <LevelView map={level1} ariaLabel="Map of level 1" outlinedAreaId={area.id} />,
    );
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-outlined-area', area.id);
    expect(svg?.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
    rerender(<LevelView map={level1} ariaLabel="Map of level 1" outlinedAreaId={null} />);
    expect(container.querySelector('svg path')).toBeNull();
  });

  it('centres on an area at its label, and again when the count rises after a pan', () => {
    const [first, second] = level1.areas;
    if (!first || !second) throw new Error('No areas.');
    const props = { map: level1, ariaLabel: 'Map of level 1', outlinedAreaId: null, reducedMotion: true };
    // jsdom gives the container no size, so the map's viewport is one pixel square.
    const viewport = { width: 1, height: 1 };
    const { container, rerender } = render(<LevelView {...props} centre={{ areaId: first.id, count: 1 }} />);
    expect(centreOf(container, viewport).x).toBeCloseTo(first.anchor.x);
    expect(centreOf(container, viewport).y).toBeCloseTo(first.anchor.y);
    rerender(<LevelView {...props} centre={{ areaId: second.id, count: 2 }} />);
    expect(centreOf(container, viewport).x).toBeCloseTo(second.anchor.x);
    rerender(<LevelView {...props} centre={{ areaId: first.id, count: 3 }} />);
    expect(centreOf(container, viewport).y).toBeCloseTo(first.anchor.y);
  });
});
