import { describe, expect, it } from 'vitest';
import { barTop, BAR_ABOVE_FEET, figureAbove, nameSide } from './labels';

describe('the hit point bar', () => {
  it('sits against the figure’s feet, below its head', () => {
    expect(barTop(21)).toBe(21 - BAR_ABOVE_FEET);
    expect(barTop(45.4)).toBe(41);
  });
});

describe('the name over a figure', () => {
  const stack = [{ pos: [4, 3] as [number, number] }, { pos: [4, 5] as [number, number] }];

  it('goes under the figure when another figure stands in the square above', () => {
    expect(figureAbove([4, 4], stack)).toBe(true);
    expect(nameSide([4, 4], stack)).toBe('below');
  });

  it('goes over the figure when the square above is empty, whatever stands below or beside it', () => {
    expect(nameSide([4, 3], stack)).toBe('above');
    expect(nameSide([4, 5], [{ pos: [4, 6] }, { pos: [3, 4] }, { pos: [5, 4] }])).toBe('above');
  });

  it('counts a figure walking between squares as the square it is nearest', () => {
    expect(nameSide([4, 4], [{ pos: [4.2, 3.4] }])).toBe('below');
    expect(nameSide([4, 4], [{ pos: [4.2, 3.6] }])).toBe('above');
  });
});
