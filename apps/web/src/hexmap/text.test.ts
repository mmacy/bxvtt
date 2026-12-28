import { describe, expect, it } from 'vitest';
import { chartCorrected } from './marker';
import { actOn, cursorSentence, estimateText, hexTitle, marchTime, routeLine, terrainLabel } from './text';
import { TRAVEL } from './testSupport';

const { barrow, crossing, lost, owed, found } = TRAVEL;

function read(travel: typeof barrow, at: string, options: { picking?: boolean; moves?: boolean } = {}) {
  const moves = options.moves === false ? [] : travel.moves;
  const act = actOn(at, { chart: travel.chart, moves, picking: options.picking });
  return cursorSentence(at, travel.chart, { at: travel.at, crossedPercent: travel.crossed_percent }, act);
}

describe("the cursor's sentence", () => {
  it("reads the party's hex", () => {
    expect(read(barrow, '0202')).toBe(
      'Hex 0202. Hills. The party is here. The Barrow, an entrance. Press Enter to inspect this hex.',
    );
    expect(read(crossing, '0302')).toContain('The party is here, 33% across. Crow Tor. A trail runs south.');
  });

  it('reads a hex that a march can aim at, with its time and what Enter does', () => {
    expect(read(barrow, '0302')).toBe(
      'Hex 0302. Hills. Crow Tor. A trail runs south. Northeast, 6 hours. Press Enter to choose this direction.',
    );
  });

  it('gives no time that the view leaves out', () => {
    const [north, ...rest] = barrow.moves;
    if (north === undefined) throw new Error('The answer has no moves.');
    const travel = { ...barrow, moves: [{ ...north, rounds: null }, ...rest] };
    expect(read(travel, '0201')).toBe('Hex 0201. Mountains. Press Enter to choose north.');
  });

  it('reads an unknown hex, and an entrance that the map has on one', () => {
    expect(read(barrow, '0805')).toBe('Hex 0805. Unknown.');
    expect(read(lost, '0702', { moves: false })).toBe(
      'Hex 0702. Unknown. The Barrow, an entrance. Press Enter to inspect this hex.',
    );
  });

  it('reads a town and a named road', () => {
    expect(read(barrow, '0404')).toContain(
      'Settled land. Millford, a town. The Mill Road runs northeast. A trail runs north.',
    );
  });

  it("puts a referee's pick before a choice", () => {
    expect(read(barrow, '0302', { picking: true })).toMatch(
      /Press Enter to choose this hex or Escape to cancel\.$/,
    );
  });
});

describe('labels', () => {
  it('names each terrain as the rules do', () => {
    const names = ['clear', 'settled', 'city', 'forest', 'barren', 'water'].map(terrainLabel);
    expect(names).toEqual(['Open country', 'Settled land', 'City', 'Forest', 'Barren land', 'Water']);
  });

  it('says a time in hours and minutes', () => {
    expect(marchTime(2160)).toBe('6 hours');
    expect(marchTime(960)).toBe('2 hours 40 minutes');
    expect(marchTime(0)).toBe('0 hours');
    expect(estimateText({ rounds: 0 })).toBe('No time');
    expect(estimateText({ rounds: null })).toBeNull();
  });

  it('heads a hex with its number and terrain, and names a route by its kind when it has no name', () => {
    expect(hexTitle(barrow.chart, '0302')).toBe('Hex 0302 · Hills');
    expect(hexTitle(lost.chart, '0702')).toBe('Hex 0702 · Unknown');
    expect(routeLine({ kind: 'trail', name: '', directions: ['north', 'southeast'] })).toBe(
      'Trail · North and southeast',
    );
  });
});

describe('a corrected map', () => {
  it('is one that differs in a hex both have, or another map', () => {
    expect(chartCorrected(owed.chart, found.chart)).toBe(false);
    const hexes = owed.chart.hexes.map((hex) =>
      hex.at === '0603' ? { ...hex, terrain: 'hills' as const } : hex,
    );
    expect(chartCorrected(owed.chart, { ...owed.chart, hexes })).toBe(true);
    expect(chartCorrected(owed.chart, barrow.chart)).toBe(true);
  });
});
