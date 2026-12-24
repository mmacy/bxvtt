import { describe, expect, it } from 'vitest';
import { firstShare, wholeRows } from './columnFit';

describe('the rows that fit', () => {
  const bottoms = [40, 100, 150];

  it('shows every row that fits with no button, and otherwise only whole rows over the button', () => {
    expect(wholeRows(bottoms, 150, 32)).toBe(3);
    expect(wholeRows(bottoms, 149, 32)).toBe(2);
    expect(wholeRows(bottoms, 131, 32)).toBe(1);
    expect(wholeRows(bottoms, 60, 32)).toBe(0);
    expect(wholeRows([], 0, 32)).toBe(0);
  });

  it('gives way no further than the list needs, and as far as it can when nothing is enough', () => {
    const shares = [
      { folds: false, room: 90 },
      { folds: true, room: 140 },
      { folds: true, room: 180 },
    ];
    expect(firstShare(shares, 80)).toBe(0);
    expect(firstShare(shares, 141)).toBe(2);
    expect(firstShare(shares, 400)).toBe(2);
  });
});
