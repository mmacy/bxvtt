import type { PlayerView } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import { withCompanions } from './PartyPanel';

function view(marching_order: string[], companions: string[]): PlayerView {
  return { marching_order, companions: companions.map((id) => ({ id })) } as unknown as PlayerView;
}

describe('the marching order sent for the members the panel lists', () => {
  it('keeps each companion of the referee in their place', () => {
    expect(withCompanions(['c', 'a', 'b'], view(['a', 'x', 'b', 'y', 'c'], ['x', 'y']))).toEqual([
      'c',
      'x',
      'a',
      'y',
      'b',
    ]);
  });

  it('is the listed order when the referee controls nobody', () => {
    expect(withCompanions(['b', 'a'], view(['a', 'b'], []))).toEqual(['b', 'a']);
  });
});
