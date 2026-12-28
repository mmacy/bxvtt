import { describe, expect, it } from 'vitest';
import { partyMovesAbout } from './game';

describe('the modes that the party moves about in', () => {
  it('are town, a dungeon, and the wilderness, and none of an encounter, a fight, or an ended game', () => {
    const modes = [
      'town',
      'exploring',
      'traveling',
      'encounter',
      'battle',
      'tactical',
      'returning',
      'game_over',
      'victory',
      'left',
    ];
    expect(modes.filter(partyMovesAbout)).toEqual(['town', 'exploring', 'traveling']);
    expect(partyMovesAbout(null)).toBe(false);
  });
});
