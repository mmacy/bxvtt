import { beforeAll, describe, expect, it, vi } from 'vitest';
import { centreOf } from './geometry';
import { paintChart, type HexScene } from './paint';
import { TERRAIN_SIGN } from './signs';
import { recordingContext, TRAVEL } from './testSupport';
import { chartColours } from './theme';
import { fitSheet } from './view';

class FakePath {
  constructor(readonly d: string) {}
}

beforeAll(() => {
  vi.stubGlobal('Path2D', FakePath);
  return () => vi.unstubAllGlobals();
});

function draw(
  travel: (typeof TRAVEL)[keyof typeof TRAVEL],
  size: [number, number],
  more: Partial<HexScene> = {},
) {
  const viewport = { width: size[0], height: size[1] };
  const recorded = recordingContext();
  const colours = { ...chartColours(document.body), target: 'target', cursor: 'cursor', focus: 'focus' };
  const names = paintChart(
    recorded.ctx,
    {
      chart: travel.chart,
      at: travel.at,
      marker: centreOf(travel.at),
      crossedPercent: travel.crossed_percent,
      moves: travel.moves,
      movesFrom: travel.at,
      chosen: null,
      keycaps: true,
      night: 0,
      cursor: null,
      layers: [],
      ...more,
    },
    fitSheet(travel.chart, viewport, 20),
    viewport,
    colours,
  );
  const signs = recorded.drawn
    .filter(({ method }) => method === 'stroke')
    .flatMap(({ args }) => (args[0] instanceof FakePath ? [args[0].d] : []));
  return { ...recorded, names: names.map(({ label }) => label.text), signs };
}

const STAGE: [number, number] = [628, 720];
const PHONE: [number, number] = [390, 640];

describe('the sheet', () => {
  it('numbers every hex, known or not, while there is room', () => {
    const numbers = draw(TRAVEL.barrow, STAGE)
      .texts()
      .filter((text) => /^\d{4}$/.test(text));
    expect(new Set(numbers).size).toBe(48);
  });

  it('has no numbers on a phone, where open country still has a sign of its own', () => {
    const { texts, signs } = draw(TRAVEL.barrow, PHONE);
    expect(texts().filter((text) => /^\d{4}$/.test(text))).toEqual([]);
    // Two hexes of the Vale are open country, and an unknown hex has no sign at all.
    expect(signs.filter((d) => d === TERRAIN_SIGN.clear)).toHaveLength(2);
    expect(signs.filter((d) => Object.values(TERRAIN_SIGN).includes(d))).toHaveLength(
      TRAVEL.barrow.chart.hexes.length,
    );
  });

  it('names the towns, the place, and an entrance on a hex that nobody has seen', () => {
    expect(draw(TRAVEL.barrow, STAGE).names).toEqual(
      expect.arrayContaining(['The Barrow', 'Millford', 'Hilltop', 'Crow Tor']),
    );
    expect(draw(TRAVEL.lost, STAGE).names).toContain('The Barrow');
  });

  it('gives each open direction its key, and none on a coarse pointer', () => {
    const keys = (texts: string[]) => texts.filter((text) => /^\d$/.test(text));
    expect(keys(draw(TRAVEL.barrow, STAGE).texts())).toEqual(['8', '9', '3', '2', '1', '7']);
    expect(keys(draw(TRAVEL.barrow, STAGE, { keycaps: false }).texts())).toEqual([]);
  });

  it('outlines no closed direction, and the chosen one with a solid line', () => {
    const [north, ...rest] = TRAVEL.barrow.moves;
    if (north === undefined) throw new Error('The answer has no moves.');
    const moves = [{ ...north, open: false, to: null }, ...rest];
    const { drawn } = draw(TRAVEL.barrow, STAGE, { moves, chosen: 'south', keycaps: false });
    const outlines = drawn.filter(
      ({ method, args, strokeStyle }) => method === 'stroke' && args.length === 0 && strokeStyle === 'target',
    );
    // Five targets, and the shaft of the arrow.
    expect(outlines.filter(({ dash }) => dash.length > 0)).toHaveLength(4);
    expect(outlines.filter(({ dash }) => dash.length === 0)).toHaveLength(2);
  });

  it("draws a layer's marks, and keeps every name clear of them", () => {
    const everywhere = [[0, 0, 628, 720]] as const;
    const { names } = draw(TRAVEL.barrow, STAGE, { layers: [{ id: 'cover', draw: () => everywhere }] });
    expect(names).toEqual([]);
  });
});
