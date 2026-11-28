import { describe, expect, it } from 'vitest';
import { laneSize, layoutParty, placeLabels } from './RangeTrack';

describe('placeLabels', () => {
  it('leaves every label below when the groups stand far apart', () => {
    expect(placeLabels({ a: 0, b: 200 }, false)).toEqual({
      a: { above: false, maxWidth: null },
      b: { above: false, maxWidth: null },
    });
  });

  it('moves the nearer of two crowded groups above its token', () => {
    // A giant centipede at 5 feet and a medusa at 30 feet, 40 pixels apart on a phone.
    expect(placeLabels({ centipede: 100, medusa: 140 }, false)).toEqual({
      centipede: { above: true, maxWidth: null },
      medusa: { above: false, maxWidth: null },
    });
  });

  it('alternates below, above, below from the farthest of three crowded groups', () => {
    const places = placeLabels({ near: 0, middle: 50, far: 100 }, false);
    expect([places.far?.above, places.middle?.above, places.near?.above]).toEqual([false, true, false]);
  });

  it('never lets a label run into a label two groups along on the same side', () => {
    // Three groups 40 pixels apart: the nearest label has no room below or above, so it truncates below.
    const places = placeLabels({ near: 0, middle: 40, far: 80 }, false);
    expect(places).toEqual({
      far: { above: false, maxWidth: null },
      middle: { above: true, maxWidth: null },
      near: { above: false, maxWidth: 72 },
    });
  });

  it('truncates a crowded label to the gap on a compact track, where nothing fits above', () => {
    expect(placeLabels({ centipede: 100, medusa: 140 }, true).centipede).toEqual({
      above: false,
      maxWidth: 32,
    });
  });
});

describe('layoutParty', () => {
  const columns = (layout: ReturnType<typeof layoutParty>) => {
    const byOffset = new Map<number, string[]>();
    for (const [id, place] of Object.entries(layout.places))
      byOffset.set(place.offsetPx, [...(byOffset.get(place.offsetPx) ?? []), id]);
    return [...byOffset.entries()].sort((a, b) => b[0] - a[0]).map(([, ids]) => ids);
  };

  it('puts a width of 2 in a front rank column of two, and the third member in the column behind', () => {
    const layout = layoutParty([[0, ['tinks', 'flarg', 'wren']]], new Set(['tinks', 'flarg']), true);
    expect(columns(layout)).toEqual([['tinks', 'flarg'], ['wren']]);
    expect(layout.ranks).toEqual([{ anchor: 0, front: 2, behind: 1 }]);
    expect(layout.places.wren?.rank).toBe('behind');
    expect(layout.places.tinks).toMatchObject({ rank: 'front', row: 0, count: 2 });
  });

  it('stands six members of a width of 6 in one front rank column of six, with nobody behind', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'];
    const layout = layoutParty([[0, six]], new Set(six), true);
    expect(columns(layout)).toEqual([six]);
    expect(layout.ranks).toEqual([{ anchor: 0, front: 6, behind: 0 }]);
    expect(layout.tallest).toBe(6);
  });

  it('stands eight members at a width of 6 in a column of six and a column of two behind', () => {
    const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const layout = layoutParty([[0, eight]], new Set(eight.slice(0, 6)), true);
    expect(columns(layout)).toEqual([eight.slice(0, 6), ['g', 'h']]);
  });

  it('draws one column with no rank for a party of one or three with nobody in the front rank', () => {
    expect(layoutParty([[0, ['a']]], new Set(), true)).toMatchObject({ ranks: [], tallest: 1 });
    const three = layoutParty([[0, ['a', 'b', 'c']]], new Set(), true);
    expect(columns(three)).toEqual([['a', 'b', 'c']]);
    expect(three.places.a?.rank).toBeNull();
  });

  it('keeps the columns but states no rank while a beat has moved a member', () => {
    const layout = layoutParty(
      [
        [20, ['flarg']],
        [0, ['tinks', 'wren']],
      ],
      new Set(['flarg', 'tinks']),
      false,
    );
    expect(layout.ranks).toEqual([]);
    expect(Object.values(layout.places).every((place) => place.rank === null)).toBe(true);
    expect(layout.places.flarg?.anchor).toBe(20);
  });
});

describe('laneSize', () => {
  it('keeps 156 pixels for up to three members and grows to fit six or eight', () => {
    expect(laneSize(3, 0, false)).toEqual({ height: 156, center: 86 });
    expect(laneSize(6, 0, false)).toEqual({ height: 284, center: 150 });
    expect(laneSize(8, 0, false).height).toBe(368);
  });

  it('lets monster groups at one distance make the lane taller', () => {
    expect(laneSize(1, 172, false).height).toBe(328);
  });
});
