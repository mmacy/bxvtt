import { describe, expect, it } from 'vitest';
import { outlinePath } from './outline';

/** The segments of a path, sorted, so a test doesn't depend on the order the cells come in. */
function segments(path: string): string[] {
  return path
    .split('M')
    .filter((part) => part !== '')
    .sort();
}

describe('outlinePath', () => {
  it('draws the four sides of one cell', () => {
    expect(segments(outlinePath([[2, 3]]))).toEqual(['2 3H3', '2 3V4', '2 4H3', '3 3V4']);
  });

  it('leaves out the side two cells of the area share', () => {
    const path = outlinePath([
      [0, 0],
      [1, 0],
    ]);
    expect(segments(path)).toHaveLength(6);
    expect(segments(path)).not.toContain('1 0V1');
  });

  it('draws the edge of a hole in the area', () => {
    const ring: [number, number][] = [];
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) if (x !== 1 || y !== 1) ring.push([x, y]);
    // Twelve outer sides and the hole's four.
    expect(segments(outlinePath(ring))).toHaveLength(16);
    expect(segments(outlinePath(ring))).toContain('1 1H2');
  });

  it('counts a cell listed twice once, and gives an empty path for no cells', () => {
    expect(
      outlinePath([
        [0, 0],
        [0, 0],
      ]),
    ).toBe(outlinePath([[0, 0]]));
    expect(outlinePath([])).toBe('');
  });
});
