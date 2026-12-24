import type { MemberView } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import { isDeserting } from './deserters';

const wren = (...conditions: string[]) =>
  ({ kind: 'player_character', conditions, retainer: null }) as unknown as MemberView;
const hild = (deserting: boolean) =>
  ({ kind: 'retainer', conditions: [], retainer: { deserting } }) as unknown as MemberView;

describe('isDeserting', () => {
  it('reads the mark while a player character stands', () => {
    expect(isDeserting(hild(true), [wren('dead'), wren('asleep'), hild(true)])).toBe(true);
    expect(isDeserting(hild(false), [wren(), hild(false)])).toBe(false);
    expect(isDeserting(wren(), [wren()])).toBe(false);
  });

  it('is false once every player character is dead or turned to stone, whatever the mark says', () => {
    expect(isDeserting(hild(true), [wren('dead'), wren('petrified'), hild(true)])).toBe(false);
  });
});
