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
        { at: 'b', text: 'Millford upon Ash', rank: 1 },
        { at: 'c', text: 'Hilltop', rank: 1 },
      ],
      marks,
    );
    expect(placed.map(({ label }) => label.text)).toContain('Hilltop');
    const boxes = [...marks, ...placed.map(({ box }) => box)];
    boxes.forEach((one, i) => boxes.slice(i + 1).forEach((other) => expect(overlap(one, other)).toBe(false)));
  });

  it('leaves out the later name when both have the same room', () => {
    const everything: HexLabel[] = [
      { at: 'a', text: 'A long name for a crag', rank: 3 },
      { at: 'a', text: 'A long name for a town', rank: 1 },
    ];
    const wall: Box = [0, 140, 500, 400];
    expect(place(everything, [wall]).map(({ label }) => label.text)).toEqual(['A long name for a town']);
  });

  it("puts a marker's tag beside it when there is no room below", () => {
    const tag: HexLabel = { at: 'a', text: 'Tag', rank: 5, tag: true };
    expect(place([tag], [], 'a')[0]?.align).toBe('center');
    expect(place([tag], [[60, 113, 140, 200]], 'a')[0]?.align).toBe('left');
  });
});
