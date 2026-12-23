import { describe, expect, it } from 'vitest';
import { partyRecommendation } from './partyLine';

describe('partyRecommendation', () => {
  const line = (min_size: number | null, max_size: number | null, max_level = 1) =>
    partyRecommendation({ party: { min_level: 1, max_level, min_size, max_size } });
  it.each([
    [line(3, 6), 'For 3 to 6 characters of level 1'],
    [line(4, 4, 2), 'For 4 characters of levels 1 to 2'],
    [line(1, 1), 'For 1 character of level 1'],
    [line(null, 1), 'For up to 1 character of level 1'],
    [line(null, null), 'For characters of level 1'],
  ])('%s', (text, expected) => {
    expect(text).toBe(expected);
  });
});
