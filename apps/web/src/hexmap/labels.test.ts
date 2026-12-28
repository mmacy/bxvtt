import { describe, expect, it } from 'vitest';
import { overlap, placeLabels } from './labels';
import type { Box, HexLabel } from './types';

const HEX = 88;
const spots: Record<string, { x: number; y: number }> = {
  a: { x: 100, y: 100 },
  b: { x: 166, y: 100 },
  c: { x: 400, y: 100 },
};
const place = (labels: HexLabel[], marks: Box[] = [], marker?: string) =>
  placeLabels({
    labels,
    marks,
    centre: (at) => spots[at] ?? { x: 0, y: 0 },
    hexWidth: HEX,
    marker: (at) => (at === marker ? 12 : undefined),
    measure: (label) => label.text.length * 6,
  });

describe('the names on the map', () => {
  it('keeps every name clear of the marks and of the names before it', () => {
    const marks: Box[] = [[90, 120, 110, 132]];
    const placed = place(
      [
        { at: 'a', text: 'The Barrow', rank: 0 },
        { at: 'b', text: 'Millford', rank: 1 },
        { at: 'c', text: 'Hilltop', rank: 1 },
      ],
      marks,
    );
    expect(placed.map(({ label }) => label.text)).toContain('Hilltop');
    const boxes = [...marks, ...placed.map(({ box }) => box)];
    boxes.forEach((one, i) => boxes.slice(i + 1).forEach((other) => expect(overlap(one, other)).toBe(false)));
  });

  it('leaves out the later name when both have the same room', () => {
    const both: HexLabel[] = [
      { at: 'a', text: 'A crag', rank: 3 },
      { at: 'a', text: 'A town', rank: 1 },
    ];
    // The hex reaches from 62 to 138, and the wall leaves one line of it.
    const wall: Box = [0, 118, 500, 400];
    expect(place(both, [wall]).map(({ label }) => label.text)).toEqual(['A town']);
  });

  it('goes up from the foot of its hex when something is there', () => {
    const foot = place([{ at: 'a', text: 'Crow Tor', rank: 3 }])[0];
    const above = place([{ at: 'a', text: 'Crow Tor', rank: 3 }], [[60, 122, 140, 140]])[0];
    if (foot === undefined || above === undefined) throw new Error('A name is missing.');
    expect(above.y).toBeLessThan(foot.y);
  });

  it('leaves out a name that is wider than its hex', () => {
    expect(place([{ at: 'a', text: 'Millford on Ash', rank: 3 }])).toEqual([]);
    expect(place([{ at: 'a', text: 'Millford Abbey', rank: 3 }])).toHaveLength(1);
  });

  it("puts a marker's tag beside it when there is no room below", () => {
    const tag: HexLabel = { at: 'a', text: 'Tag', rank: 5, tag: true };
    expect(place([tag], [], 'a')[0]?.align).toBe('center');
    expect(place([tag], [[60, 113, 140, 200]], 'a')[0]?.align).toBe('left');
  });
});
