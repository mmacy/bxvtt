import { describe, expect, it } from 'vitest';
import { awardLength, type AfterAward } from './expedition';

const WREN = 'character-0001';
const ODO = 'character-0002';
const award = { share: 200, survivors: [WREN, ODO] };
const xp = (memberId: string): AfterAward => ({ type: 'xp_awarded', memberId });
const level = (memberId: string): AfterAward => ({ type: 'leveled_up', memberId });
const length = (after: AfterAward[], of = award) => awardLength(of, after, (item) => item);

describe('awardLength', () => {
  it('counts one gain for each survivor, with the level that came with it', () => {
    expect(length([xp(WREN), level(WREN), xp(ODO)])).toBe(3);
  });

  it('stops after the last survivor, before what a trigger grants in the same command', () => {
    expect(length([xp(WREN), xp(ODO), xp(WREN), level(WREN), xp(ODO), level(ODO)])).toBe(2);
  });

  it("stops at anything that isn't a survivor's gain", () => {
    expect(length([xp(WREN), { type: 'item_acquired', memberId: ODO }, xp(ODO)])).toBe(1);
    expect(length([xp('character-0003'), xp(WREN)])).toBe(0);
    expect(length([xp(WREN), level(ODO)])).toBe(1);
  });

  it('counts nothing after an award too small to divide', () => {
    expect(length([xp(WREN), xp(ODO)], { ...award, share: 0 })).toBe(0);
  });
});
