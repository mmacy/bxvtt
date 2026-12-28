import { beforeAll, describe, expect, it, vi } from 'vitest';
import { worldToScreen, type Camera } from '@/map/camera';
import { addressesOf, addressOf, APOTHEM, centreOf, columnAndRow, type HexDirection } from './geometry';
import { largeMap, marsh } from './harness/charts';
import { keepsToHex, overlap } from './labels';
import { paintChart, type HexScene } from './paint';
import { SIGN_REACH, TERRAIN_SIGN } from './signs';
import { extentOf, recordingContext, TRAVEL, type Drawn } from './testSupport';
import type { Box } from './types';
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
  view?: Camera,
) {
  const viewport = { width: size[0], height: size[1] };
  const camera = view ?? fitSheet(more.chart ?? travel.chart, viewport, 20);
  const recorded = recordingContext();
  const colours = {
    ...chartColours(document.body),
    target: 'target',
    cursor: 'cursor',
    focus: 'focus',
    ...LINES,
  };
  const placed = paintChart(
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
    camera,
    viewport,
    colours,
  );
  const signs = recorded.drawn
    .filter(({ method }) => method === 'stroke')
    .flatMap(({ args }) => (args[0] instanceof FakePath ? [args[0].d] : []));
  const centre = (at: string) => worldToScreen(camera, viewport, centreOf(at));
  return {
    ...recorded,
    placed,
    names: placed.map(({ label }) => label.text),
    signs,
    centre,
    hexWidth: camera.zoom,
  };
}

/** A colour of its own for each kind of line, so that a test can tell them apart. */
const LINES = { ink: 'ink', water: 'water', paper: 'paper' };

/** Where each number of a hex is drawn: the middle of its baseline. */
const numbersOf = (drawn: readonly Drawn[]) =>
  drawn.flatMap(({ method, args }) => {
    const [text, x, y] = args;
    return method === 'fillText' && /^\d{4}$/.test(String(text)) ? [[String(text), x, y] as const] : [];
  });

/** The box of the ink of every terrain's sign, from where the sign is drawn and the path that it's drawn with. */
function signBoxes(drawn: readonly Drawn[]): Box[] {
  const terrains = new Set(Object.values(TERRAIN_SIGN));
  let [x, y, size] = [0, 0, 1];
  return drawn.flatMap(({ method, args }) => {
    if (method === 'translate') [x, y] = args as [number, number];
    if (method === 'scale') size = Number(args[0]);
    if (method !== 'stroke' || !(args[0] instanceof FakePath) || !terrains.has(args[0].d)) return [];
    const [left, top, right, bottom] = extentOf(args[0].d);
    return [[x + left * size, y + top * size, x + right * size, y + bottom * size]];
  });
}

/** Every straight line of two points, with its colour. */
function linesOf(drawn: readonly Drawn[]) {
  const lines: { from: number[]; to: number[]; colour: unknown; dashed: boolean }[] = [];
  let path: Drawn[] = [];
  for (const call of drawn) {
    if (call.method === 'beginPath') path = [];
    else if (call.method !== 'stroke' || call.args.length > 0) path.push(call);
    else {
      const [first, second, ...rest] = path;
      if (first?.method === 'moveTo' && second?.method === 'lineTo' && rest.length === 0)
        lines.push({
          from: first.args as number[],
          to: second.args as number[],
          colour: call.strokeStyle,
          dashed: call.dash.length > 0,
        });
    }
  }
  return lines;
}

/** The hex beside another. An even column sits half a hex lower. */
function beside(at: string, direction: HexDirection): string {
  const [column, row] = columnAndRow(at);
  const across = direction.endsWith('east') ? 1 : direction.endsWith('west') ? -1 : 0;
  if (across === 0) return addressOf(column, row + (direction === 'south' ? 1 : -1));
  const lower = column % 2 === 0 ? 1 : 0;
  return addressOf(column + across, row + lower - (direction.startsWith('north') ? 1 : 0));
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

  it('puts each number at the top of its own hex', () => {
    const { drawn, centre, hexWidth } = draw(TRAVEL.barrow, STAGE);
    const numbers = numbersOf(drawn);
    expect(numbers.map(([at]) => at)).toEqual(addressesOf(TRAVEL.barrow.chart));
    for (const [at, x, y] of numbers) {
      expect(x).toBeCloseTo(centre(at).x);
      const above = (centre(at).y - Number(y)) / hexWidth;
      expect(above).toBeGreaterThan(0.25);
      // The digits stand on the line, and the hex ends above them.
      expect(above).toBeLessThan(APOTHEM - 0.08);
    }
  });

  it('draws each road, trail, and river from the middle of its hex to the side that it leaves by', () => {
    const [first, ...others] = TRAVEL.barrow.chart.hexes;
    if (first === undefined) throw new Error('The chart has no hexes.');
    const river = { kind: 'river' as const, name: '', directions: ['north', 'southeast'] as HexDirection[] };
    const chart = { ...TRAVEL.barrow.chart, hexes: [{ ...first, routes: [river] }, ...others] };
    const { drawn, centre } = draw(TRAVEL.barrow, STAGE, { chart, moves: [] });
    const lines = linesOf(drawn);
    const colours = { road: ['ink', 'paper'], trail: ['ink'], river: ['water'] };
    let expected = 0;
    for (const hex of chart.hexes)
      for (const route of hex.routes)
        for (const direction of route.directions) {
          const from = centre(hex.at);
          const next = centre(beside(hex.at, direction));
          const side = [(from.x + next.x) / 2, (from.y + next.y) / 2];
          const here = lines.filter(
            (line) =>
              Math.hypot((line.from[0] ?? 0) - from.x, (line.from[1] ?? 0) - from.y) < 0.01 &&
              Math.hypot((line.to[0] ?? 0) - (side[0] ?? 0), (line.to[1] ?? 0) - (side[1] ?? 0)) < 0.01,
          );
          expect(here.map(({ colour }) => colour)).toEqual(colours[route.kind]);
          expect(here.every(({ dashed }) => dashed === (route.kind === 'trail'))).toBe(true);
          expected += here.length;
        }
    expect(expected).toBeGreaterThan(12);
    expect(lines).toHaveLength(expected);
  });

  it('draws the shore along the sides that have water beyond them', () => {
    const shore: HexDirection[] = ['northeast', 'south', 'northwest'];
    const hexes = TRAVEL.barrow.chart.hexes.map((hex) => ({
      ...hex,
      routes: [],
      shore: hex.at === '0302' ? shore : [],
    }));
    const { drawn, centre, hexWidth } = draw(TRAVEL.barrow, STAGE, {
      chart: { ...TRAVEL.barrow.chart, hexes },
      moves: [],
    });
    const lines = linesOf(drawn);
    expect(lines.map(({ colour, dashed }) => [colour, dashed])).toEqual(shore.map(() => ['water', true]));
    lines.forEach(({ from, to }, i) => {
      const at = centre('0302');
      const next = centre(beside('0302', shore[i] ?? 'north'));
      const [x, y] = [((from[0] ?? 0) + (to[0] ?? 0)) / 2, ((from[1] ?? 0) + (to[1] ?? 0)) / 2];
      const outward = Math.hypot(x - at.x, y - at.y) / Math.hypot(next.x - at.x, next.y - at.y);
      // Just inside the side, which is half of the way to the next hex, and as long as most of it.
      expect(outward).toBeGreaterThan(0.4);
      expect(outward).toBeLessThan(0.5);
      expect(Math.hypot(next.x - x, next.y - y) + Math.hypot(x - at.x, y - at.y)).toBeCloseTo(
        Math.hypot(next.x - at.x, next.y - at.y),
      );
      expect(Math.hypot((to[0] ?? 0) - (from[0] ?? 0), (to[1] ?? 0) - (from[1] ?? 0))).toBeGreaterThan(
        hexWidth * 0.4,
      );
    });
  });

  /** The boxes of the numbers that a drawing has, with the width that the recording context gives a letter. */
  const numberBoxes = (drawn: readonly Drawn[], zoom: number) =>
    numbersOf(drawn).map(([, x, base]): Box => [
      Number(x) - 12,
      Number(base) - Math.max(9, zoom * 0.1) * 0.75,
      Number(x) + 12,
      Number(base),
    ]);

  describe.each([
    ['the marsh', marsh()],
    ['the marsh, with the party in its town', { ...marsh(), at: '0404' }],
    ['the Kingsway', TRAVEL.kingsway],
    ['the Vale', TRAVEL.barrow],
  ])('the names of %s', (_, travel) => {
    it.each([44, 52, 56, 60, 72, 88, 104, 130, 175, 220])(
      'touch no number and no other mark, with hexes %i pixels wide',
      (zoom) => {
        const { x, y } = centreOf(travel.at);
        const { drawn, placed, centre } = draw(travel, [1400, 1400], {}, { x, y, zoom });
        const signs = signBoxes(drawn);
        const numbers = numberBoxes(drawn, zoom);
        expect(numbers.length > 0).toBe(zoom >= 56);
        // The party stands on the name of a small hex.
        if (zoom >= 60) expect(placed.length).toBeGreaterThan(0);
        for (const { label, box } of placed) {
          expect(keepsToHex(box, centre(label.at), zoom), label.text).toBe(true);
          expect(numbers.filter((number) => overlap(box, number))).toEqual([]);
          expect(
            signs.filter((sign) => overlap(box, sign)),
            label.text,
          ).toEqual([]);
        }
        placed.forEach(({ box }, i) =>
          placed.slice(i + 1).forEach((other) => expect(overlap(box, other.box)).toBe(false)),
        );
      },
    );
  });

  it('knows how far the ink of each sign reaches', () => {
    const HALF_A_LINE = 0.7;
    for (const [terrain, d] of Object.entries(TERRAIN_SIGN)) {
      const [left, top, right, bottom] = extentOf(d);
      const reach = SIGN_REACH[terrain as keyof typeof SIGN_REACH];
      [-left, -top, right, bottom].forEach((ink, i) => {
        const room = (reach[i] ?? 0) - ink - HALF_A_LINE;
        expect(room, terrain).toBeGreaterThanOrEqual(-0.001);
        expect(room, terrain).toBeLessThan(0.11);
      });
    }
  });

  it.each(Object.keys(TERRAIN_SIGN) as (keyof typeof TERRAIN_SIGN)[])(
    "keep off their own hex's sign: %s",
    (terrain) => {
      const base = marsh();
      const [first] = base.chart.hexes;
      if (first === undefined) throw new Error('The chart has no hexes.');
      const hexes = [
        ...base.chart.hexes.filter(({ at }) => at !== '0305'),
        {
          ...first,
          at: '0305',
          terrain,
          name: 'Greywood',
          town_id: null,
          town_name: '',
          routes: [],
          shore: [],
        },
      ];
      const chart = { ...base.chart, hexes, sites: [], piles: [] };
      const { x, y } = centreOf('0305');
      for (const zoom of [44, 52, 60, 72, 92, 104, 130, 160, 190, 220]) {
        const { drawn, placed } = draw(base, [1400, 1400], { chart }, { x, y, zoom });
        const name = placed.find(({ label }) => label.text === 'Greywood');
        // There is room for it under every sign once the hexes are this wide.
        if (zoom >= 92) expect(name, `at ${zoom} pixels`).toBeDefined();
        if (name !== undefined)
          expect(
            signBoxes(drawn).filter((sign) => overlap(name.box, sign)),
            `at ${zoom} pixels`,
          ).toEqual([]);
      }
    },
  );

  it('leave out each name that the party passes over, for as long as it does', () => {
    const travel = { ...marsh(), at: '0405' };
    const from = centreOf('0404');
    const to = centreOf('0405');
    const view = { ...from, zoom: 104 };
    const shown = Array.from({ length: 41 }, (_, i) => {
      const t = i / 40;
      const marker = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      const { drawn, placed } = draw(travel, [628, 720], { marker, moves: [] }, view);
      const disc = drawn.filter(({ method }) => method === 'arc').at(-3)?.args as number[];
      const [x = 0, y = 0, r = 0] = disc;
      for (const { box, label } of placed) {
        const [dx, dy] = [
          x - Math.min(box[2], Math.max(box[0], x)),
          y - Math.min(box[3], Math.max(box[1], y)),
        ];
        expect(Math.hypot(dx, dy), `${label.text} under the party, ${i} of 40`).toBeGreaterThanOrEqual(r);
      }
      return placed.some(({ label }) => label.text === 'Alder');
    });
    expect(shown).toContain(false);
    expect(shown.at(-1)).toBe(true);
  });

  it('names the towns on a phone, and leaves out an entrance whose name is wider than its hex', () => {
    expect(draw(TRAVEL.barrow, PHONE).names).toEqual(expect.arrayContaining(['Millford', 'Hilltop']));
    expect(draw(marsh(), PHONE).names).toEqual(['Alder']);
  });

  it('leaves out the hexes that are off the screen', () => {
    const large = largeMap();
    const whole = addressesOf(large.chart).length;
    const { x, y } = centreOf('1510');
    const { drawn, centre } = draw(large, STAGE, { at: large.at }, { x, y, zoom: 100 });
    const seen = addressesOf(large.chart).filter((at) => {
      const middle = centre(at);
      return middle.x > -50 && middle.x < 678 && middle.y > -43 && middle.y < 763;
    });
    const numbers = numbersOf(drawn).map(([at]) => at);
    expect(numbers).toEqual(expect.arrayContaining(seen));
    expect(numbers.length).toBeLessThan(whole / 4);
    expect(drawn.filter(({ method }) => method === 'stroke').length).toBeLessThan(whole / 2);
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
      expect.arrayContaining(['Millford', 'Hilltop', 'Crow Tor']),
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
