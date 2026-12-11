import { describe, expect, it } from 'vitest';
import { battleRound } from './battle';

describe('battleRound', () => {
  it('names the round being declared, one past the rounds already resolved', () => {
    expect(battleRound({ battle_round: 0 })).toBe(1);
    expect(battleRound({ battle_round: 2 })).toBe(3);
  });

  it('is null outside a battle', () => {
    expect(battleRound(null)).toBeNull();
    expect(battleRound({ battle_round: null })).toBeNull();
  });

  it('names the open round of a battle on the grid, and the next one between rounds', () => {
    expect(battleRound({ tactical: { round: 2, round_open: true } })).toBe(2);
    expect(battleRound({ tactical: { round: 2, round_open: false } })).toBe(3);
    expect(battleRound({ tactical: { round: 0, round_open: false } })).toBe(1);
  });
});
