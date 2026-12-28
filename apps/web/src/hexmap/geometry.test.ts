import { describe, expect, it } from 'vitest';
import {
  addressesOf,
  centreOf,
  cornersOf,
  hexAt,
  hexBounds,
  sideOf,
  stepCursor,
  towardSide,
} from './geometry';
import { TRAVEL } from './testSupport';

const VALE = { width: 8, height: 6 };

describe('where the hexes lie', () => {
  it("has each move's hex on the side that the move names, in every answer of bxapi's", () => {
    let checked = 0;
    for (const { at, chart, moves } of Object.values(TRAVEL))
      for (const move of moves) {
        if (move.to == null) continue;
        // Twice as far as the middle of the side is the middle of the hex beyond it.
        expect(hexAt(towardSide(at, move.direction, 2), chart)).toBe(move.to);
        checked += 1;
      }
    expect(checked).toBe(30);
  });

  it('finds the hex under its centre and just inside each corner', () => {
    for (const at of addressesOf(VALE)) {
      expect(hexAt(centreOf(at), VALE)).toBe(at);
      for (const corner of cornersOf(at, 0.02)) expect(hexAt(corner, VALE)).toBe(at);
    }
  });

  it('has no hex off the sheet, above an even column too', () => {
    expect(hexAt({ x: centreOf('0201').x, y: 0.1 }, VALE)).toBeNull();
    expect(hexAt({ x: -0.2, y: 1 }, VALE)).toBeNull();
    expect(hexAt({ x: hexBounds(VALE).maxX + 0.1, y: 1 }, VALE)).toBeNull();
  });

  it('gives a side the two corners on it', () => {
    const middle = towardSide('0302', 'northeast');
    const [from, to] = sideOf('0302', 'northeast');
    expect((from.x + to.x) / 2).toBeCloseTo(middle.x);
    expect((from.y + to.y) / 2).toBeCloseTo(middle.y);
  });
});

describe('the cursor', () => {
  it('keeps its row to the west and the east, and its column to the north and the south', () => {
    expect(stepCursor('0302', 'ArrowRight', VALE)).toBe('0402');
    expect(stepCursor('0302', 'ArrowLeft', VALE)).toBe('0202');
    expect(stepCursor('0302', 'ArrowUp', VALE)).toBe('0301');
    expect(stepCursor('0302', 'ArrowDown', VALE)).toBe('0303');
  });

  it('stays on the sheet', () => {
    expect(stepCursor('0101', 'ArrowUp', VALE)).toBe('0101');
    expect(stepCursor('0101', 'ArrowLeft', VALE)).toBe('0101');
    expect(stepCursor('0806', 'ArrowDown', VALE)).toBe('0806');
    expect(stepCursor('0806', 'ArrowRight', VALE)).toBe('0806');
  });
});
