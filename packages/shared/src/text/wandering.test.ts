import { describe, expect, it } from 'vitest';
import { wanderingCheckLine, wanderingRangeText } from './wandering';

describe('wanderingCheckLine', () => {
  it('says "every turn" for a check each turn and counts turns otherwise', () => {
    expect(wanderingCheckLine(1, 1)).toBe('Wandering monsters: 1 in 6 every turn');
    expect(wanderingCheckLine(1, 2)).toBe('Wandering monsters: 1 in 6 every 2 turns');
    expect(wanderingCheckLine(3, 6)).toBe('Wandering monsters: 3 in 6 every 6 turns');
  });

  it('prints a chance of 0, because bxapi still brings monsters after noise or under bright light', () => {
    expect(wanderingCheckLine(0, 2)).toBe('Wandering monsters: 0 in 6 every 2 turns');
  });
});

describe('wanderingRangeText', () => {
  it('prints a range with "to" and a single roll alone', () => {
    expect(wanderingRangeText(31, 55)).toBe('31 to 55');
    expect(wanderingRangeText(2, 2)).toBe('2');
  });
});
