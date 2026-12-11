import { describe, expect, it } from 'vitest';
import { holdsMode } from './shownMode';

describe('holdsMode', () => {
  it('holds a battle on the grid on screen when it ends, as it holds an abstract battle', () => {
    expect(holdsMode('tactical', 'exploring')).toBe(true);
    expect(holdsMode('tactical', 'victory')).toBe(true);
    expect(holdsMode('battle', 'exploring')).toBe(true);
  });

  it('holds nothing for a change that leaves no battle to hold', () => {
    expect(holdsMode('encounter', 'tactical')).toBe(false);
    expect(holdsMode('tactical', 'tactical')).toBe(false);
    expect(holdsMode('tactical', null)).toBe(false);
  });
});
