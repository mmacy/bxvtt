import { describe, expect, it } from 'vitest';
import {
  columnLabel,
  columnRowLabel,
  laneSize,
  layoutParty,
  layoutPlanned,
  maxColumns,
  placeLabels,
  placePartyLabel,
  type TrackColumn,
} from './RangeTrack';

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
  const columns = (layout: ReturnType<typeof layoutParty>) =>
    layout.columns.map((column) => (column.overflow ? `+${column.ids.length}` : column.ids));
  const labels = (layout: ReturnType<typeof layoutParty>) => layout.columns.map(columnLabel);
  const rowLabels = (layout: ReturnType<typeof layoutParty>) => layout.columns.map(columnRowLabel);
  const six = ['flarg', 'tinks', 'clarence', 'mazpar', 'huge', 'doke'];

  it('gives every rank of six in a corridor of width 2 its own column, labelled from the front', () => {
    const ranks = [six.slice(0, 2), six.slice(2, 4), six.slice(4)];
    const layout = layoutParty([[0, six]], ranks, new Set(ranks[0]), true);
    expect(columns(layout)).toEqual(ranks);
    expect(labels(layout)).toEqual(['Front rank', 'Rank 2', 'Rank 3']);
    // K-4: the band is 40 px, the gap after it 12 px, and each later column 8 px after the one before.
    expect(layout.columns.map((column) => column.offsetPx)).toEqual([-36, -84, -124]);
    expect(layout.widthPx).toBe(124);
    expect(layout.tallest).toBe(2);
    expect(layout.places.huge).toMatchObject({ rank: 2, row: 0, count: 2 });
  });

  it('puts a member who closed in alone in the band, and the ranks behind him at the line', () => {
    const ranks = [['flarg'], ['tinks', 'clarence'], ['mazpar', 'huge'], ['doke']];
    const layout = layoutParty(
      [
        [20, ['flarg']],
        [0, six.slice(1)],
      ],
      ranks,
      new Set(['flarg']),
      true,
    );
    expect(columns(layout)).toEqual(ranks);
    expect(labels(layout)).toEqual(['Front rank', 'Rank 2', 'Rank 3', 'Rank 4']);
    // The stack left at the line has no band, so its column nearest the monsters says "Rank 2" in full.
    expect(rowLabels(layout)).toEqual(['Front rank', 'Rank 2', '3', '4']);
    expect(layout.columns.map((c) => [c.anchor, c.offsetPx, c.band])).toEqual([
      [20, -36, true],
      [0, -32, false],
      [0, -72, false],
      [0, -112, false],
    ]);
  });

  it('counts the ranks that don’t fit in one column, and names them in its label', () => {
    const eight = [...six, 'osric', 'wren'];
    const ranks = eight.map((id) => [id]);
    const phone = layoutParty([[0, eight]], ranks, new Set(['flarg']), true, maxColumns(364));
    expect(columns(phone)).toEqual([['flarg'], ['tinks'], '+6']);
    expect(labels(phone)).toEqual(['Front rank', 'Rank 2', 'Ranks 3 to 8']);
    // Ruling 1: under the band "Front rank", then each rank's number alone, and the count's range.
    expect(rowLabels(phone)).toEqual(['Front rank', '2', '3 to 8']);
    expect(phone.places.doke).toMatchObject({ overflow: true, rank: null });
    const desktop = layoutParty([[0, eight]], ranks, new Set(['flarg']), true, maxColumns(734));
    expect(labels(desktop)).toEqual([
      'Front rank',
      'Rank 2',
      'Rank 3',
      'Rank 4',
      'Rank 5',
      'Rank 6',
      'Ranks 7 and 8',
    ]);
    expect(rowLabels(desktop)).toEqual(['Front rank', '2', '3', '4', '5', '6', '7 and 8']);
  });

  it('fits three columns on a 390 px screen and seven on a 1440 px screen', () => {
    expect(maxColumns(364)).toBe(3);
    expect(maxColumns(734)).toBe(7);
    expect(maxColumns(100)).toBe(2);
  });

  it('draws the front rank in the band and the rest behind it with no rank, when no event stated the ranks', () => {
    const layout = layoutParty([[0, ['tinks', 'flarg', 'wren']]], [], new Set(['tinks', 'flarg']), true);
    expect(columns(layout)).toEqual([['tinks', 'flarg'], ['wren']]);
    expect(labels(layout)).toEqual(['Front rank', null]);
    expect(layout.places.wren?.rank).toBeNull();
    expect(layout.places.tinks).toMatchObject({ rank: 0, row: 0, count: 2 });
  });

  it('draws one column with no rank for a party with nobody in the front rank', () => {
    expect(layoutParty([[0, ['a']]], [], new Set(), true)).toMatchObject({ tallest: 1 });
    const three = layoutParty([[0, ['a', 'b', 'c']]], [], new Set(), true);
    expect(columns(three)).toEqual([['a', 'b', 'c']]);
    expect(three.places.a?.rank).toBeNull();
    expect(three.columns.some((column) => column.band)).toBe(false);
  });

  it('keeps the columns but states no rank once a stored round has moved a member', () => {
    const layout = layoutParty(
      [
        [20, ['flarg']],
        [0, ['tinks', 'wren']],
      ],
      [['flarg', 'tinks'], ['wren']],
      new Set(['flarg', 'tinks']),
      false,
    );
    expect(layout.columns.some((column) => column.band)).toBe(false);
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

describe('layoutPlanned', () => {
  const six = ['flarg', 'tinks', 'clarence', 'mazpar', 'huge', 'doke'];
  const ranks = [six.slice(0, 2), six.slice(2, 4), six.slice(4)];
  const ROW = 42;
  const TOKEN = 32;

  it('stands six members planned to one advance in the three ranks of two the preview states', () => {
    const layout = layoutPlanned(
      six.map((id) => [id, 20] as const),
      ranks,
    );
    expect(layout.tallest).toBe(2);
    expect(layout.marks.every((mark) => !mark.chip && mark.count === 2)).toBe(true);
    const columns = [...new Set(layout.marks.map((mark) => mark.offsetPx))];
    expect(columns).toEqual([-36, -84, -124]);
    expect(layout.marks.filter((mark) => mark.offsetPx === -84).map((mark) => mark.ids[0])).toEqual([
      'clarence',
      'mazpar',
    ]);
    // In the 156 px lane of a corridor two abreast, centred at 86 px, every planned token stays inside it.
    const lane = laneSize(Math.max(2, layout.tallest), 0, false);
    for (const mark of layout.marks) {
      const top = lane.center + (mark.row - (mark.count - 1) / 2) * ROW - TOKEN / 2;
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top + TOKEN).toBeLessThanOrEqual(lane.height);
    }
  });

  it('joins a planned stack to the one in front when its first column would overlap', () => {
    // Tinks plans 30 feet and the rest 20 feet. At 4 pixels a foot, 40 pixels can’t hold the 40 px stack Tinks stands in, with its 4 px gap.
    const planned = six.map((id) => [id, id === 'tinks' ? 30 : 20] as const);
    const joined = layoutPlanned(planned, ranks, Infinity, 4);
    expect(new Set(joined.marks.map((mark) => mark.anchor))).toEqual(new Set([30]));
    expect(joined.tallest).toBe(2);
    const apart = layoutPlanned(planned, ranks, Infinity, 20);
    expect(new Set(apart.marks.map((mark) => mark.anchor))).toEqual(new Set([30, 20]));
  });

  it('counts the ranks that don’t fit, as the party’s columns do', () => {
    const layout = layoutPlanned(
      six.map((id) => [id, 20] as const),
      six.map((id) => [id]),
      3,
    );
    expect(layout.marks.map((mark) => (mark.chip ? `+${mark.ids.length}` : mark.ids[0]))).toEqual([
      'flarg',
      'tinks',
      '+4',
    ]);
  });

  it('shows less where a planned mark would come within 4 px of a standing token or the band (ruling 2)', () => {
    const planned = six.map((id) => [id, 20] as const);
    const marks = (blockedFrom: number) =>
      layoutPlanned(planned, ranks, Infinity, Infinity, (mark) => mark.offsetPx <= blockedFrom).marks.map(
        (mark) => `${mark.offsetPx}:${mark.chip ? `+${mark.ids.length}` : mark.ids[0]}`,
      );
    // Nothing in the way: the three ranks of two, as before.
    expect(marks(-1000)).toHaveLength(6);
    // The third column is blocked, so the first stays and everyone behind is one count in the second.
    expect(marks(-124)).toEqual(['-36:flarg', '-36:tinks', '-84:+4']);
    // Only the first column is clear, so the stack is one count.
    expect(marks(-84)).toEqual(['-36:+6']);
    // No column is clear, so the stack draws nothing.
    expect(marks(0)).toEqual([]);
    // A single member keeps a portrait, never a count of one.
    const one = layoutPlanned([['huge', 20]], ranks, Infinity, Infinity, () => false);
    expect(one.marks.map((mark) => mark.chip)).toEqual([false]);
  });

  it('draws one count per advance when the projection states no ranks, and a portrait for one member', () => {
    const layout = layoutPlanned(
      [
        ['flarg', 20],
        ['clarence', 20],
        ['tinks', 30],
      ],
      null,
    );
    expect(layout.marks).toEqual([
      { anchor: 20, offsetPx: -32, row: 0, count: 1, ids: ['flarg', 'clarence'], chip: true },
      { anchor: 30, offsetPx: -32, row: 0, count: 1, ids: ['tinks'], chip: false },
    ]);
    expect(layout.tallest).toBe(1);
  });
});

describe('placePartyLabel (D-1)', () => {
  it('starts at the line when nothing is near it', () => {
    expect(placePartyLabel(100, 56, [{ start: 0, end: 40 }], 8)).toBe(100);
  });

  it('moves right of a label that ends less than the gap before the line, or covers it', () => {
    // "Rank 2" ends 1 px into the line, as in a six-member room with Flarg closed in.
    expect(placePartyLabel(100, 56, [{ start: 64, end: 101 }], 8)).toBe(109);
    expect(placePartyLabel(100, 56, [{ start: 60, end: 95 }], 8)).toBe(103);
  });

  it('goes when the move would bring it within the gap of the next label to its right', () => {
    expect(
      placePartyLabel(
        100,
        56,
        [
          { start: 64, end: 101 },
          { start: 170, end: 230 },
        ],
        8,
      ),
    ).toBeNull();
    expect(
      placePartyLabel(
        100,
        56,
        [
          { start: 64, end: 101 },
          { start: 173, end: 230 },
        ],
        8,
      ),
    ).toBe(109);
  });

  it('goes rather than cover a label that starts just after the line', () => {
    expect(placePartyLabel(100, 56, [{ start: 150, end: 210 }], 8)).toBeNull();
  });
});

describe('columnRowLabel (D-2, ruling 1)', () => {
  const count = (from: number, to: number): TrackColumn => ({
    anchor: 0,
    offsetPx: 0,
    ids: ['a', 'b'],
    rank: null,
    band: false,
    leading: false,
    overflow: { from, to },
  });

  it('writes the range alone under a count, and the full form in its name', () => {
    expect(columnRowLabel(count(2, 7))).toBe('3 to 8');
    expect(columnLabel(count(2, 7))).toBe('Ranks 3 to 8');
    expect(columnRowLabel(count(6, 7))).toBe('7 and 8');
    // N-6: two ranks are named with "and", as the label row writes them.
    expect(columnLabel(count(6, 7))).toBe('Ranks 7 and 8');
    expect(columnRowLabel(count(3, 3))).toBe('4');
  });
});
