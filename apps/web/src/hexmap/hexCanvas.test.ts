import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLIDE_MS, HexCanvas, type HexCanvasProps } from './hexCanvas';
import { installCanvas, TRAVEL } from './testSupport';
import { NOTHING_COVERED } from './view';

let canvas: ReturnType<typeof installCanvas>;
let element: HTMLCanvasElement;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout'],
  });
  canvas = installCanvas();
  element = document.body.appendChild(document.createElement('canvas'));
});

afterEach(() => {
  element.remove();
  canvas.restore();
  vi.useRealTimers();
});

const props = (travel: (typeof TRAVEL)['owed'], more: Partial<HexCanvasProps> = {}): HexCanvasProps => ({
  chart: travel.chart,
  at: travel.at,
  crossedPercent: 0,
  moves: [],
  movesFrom: travel.at,
  chosen: null,
  keycaps: false,
  daytime: true,
  cursor: null,
  layers: [],
  panning: false,
  glides: false,
  reducedMotion: false,
  inset: NOTHING_COVERED,
  cover: null,
  margin: 32,
  ...more,
});

/** Where the party's disc was drawn in each frame of a stretch of time. */
function discs(ms: number): string[] {
  const { drawn } = canvas.context();
  drawn.length = 0;
  vi.advanceTimersByTime(ms);
  return drawn
    .filter(({ method }) => method === 'arc')
    .map(({ args }) => `${Math.round(Number(args[0]))},${Math.round(Number(args[1]))}`);
}

describe("the party's marker", () => {
  it('crosses from hex to hex after a march', () => {
    const map = new HexCanvas(element);
    map.update(props(TRAVEL.owed));
    const [start] = discs(50);
    map.update(props({ ...TRAVEL.owed, at: '0603' }, { glides: true }));
    const way = discs(GLIDE_MS + 100);
    expect(new Set(way).size).toBeGreaterThan(5);
    expect(way.at(-1)).not.toBe(start);
    map.destroy();
  });

  it('is on the right hex in the very next frame after a correction, with nothing between', () => {
    const map = new HexCanvas(element);
    map.update(props(TRAVEL.owed));
    const before = new Set(discs(50));
    map.update(props(TRAVEL.found));
    const after = new Set(discs(GLIDE_MS + 100));
    expect(after.size).toBe(1);
    expect([...before]).not.toEqual([...after]);
    map.destroy();
  });

  it('jumps when the new map differs in a hex that the old one had, also after a march', () => {
    const map = new HexCanvas(element);
    map.update(props(TRAVEL.owed));
    discs(50);
    const hexes = TRAVEL.found.chart.hexes.map((hex) =>
      hex.at === '0703' ? { ...hex, terrain: 'hills' as const } : hex,
    );
    map.update(props({ ...TRAVEL.found, chart: { ...TRAVEL.found.chart, hexes } }, { glides: true }));
    expect(new Set(discs(GLIDE_MS + 100)).size).toBe(1);
    map.destroy();
  });

  it('stops drawing when nothing moves, and when it leaves the page', () => {
    const map = new HexCanvas(element);
    map.update(props(TRAVEL.owed));
    discs(200);
    expect(discs(1000)).toEqual([]);
    map.update(props({ ...TRAVEL.owed, at: '0603' }, { glides: true }));
    map.destroy();
    expect(discs(1000)).toEqual([]);
  });
});
