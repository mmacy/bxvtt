import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import { pickPlan } from './actions';

function wants(expected: number): TacticalMagicOption {
  return {
    action: 'cast',
    spell_id: 'magic_missile',
    targets: ['monster-0001', 'monster-0002'],
    aim: null,
    accepted_untargeted: false,
    rejection: { code: 'magic.cast.target_count', params: { expected } },
  } as unknown as TacticalMagicOption;
}

describe('the pick a magic option starts', () => {
  it('is a single-target pick when the spell wants one target', () => {
    expect(pickPlan(wants(1), null).kind).toBe('target');
  });

  it('is a multi-target pick when the spell wants more than one', () => {
    expect(pickPlan(wants(3), null)).toMatchObject({ kind: 'multi', want: 3 });
  });
});
