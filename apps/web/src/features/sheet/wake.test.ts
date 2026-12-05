import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import { wakePairs } from './wake';

const member = (id: string) => ({ id }) as MemberView;
const party = [member('a'), member('b'), member('c')];
const refusal = [{ code: 'exploration.wake.not_asleep', params: {} }];

describe('wakePairs', () => {
  it('offers only the pairs bxapi accepts and the viewer may act for', () => {
    const map = {
      a: { a: refusal, b: [], c: [] },
      b: { a: refusal, b: refusal, c: refusal },
      c: { a: refusal, b: refusal, c: refusal },
    } as unknown as PlayerView['wake_member_rejections'];
    const pairs = wakePairs(map, party, (id) => id !== 'c');
    expect(pairs.map(({ sleeper, waker }) => `${waker.id} wakes ${sleeper.id}`)).toEqual(['b wakes a']);
  });

  it('offers nothing from a view that has no map', () => {
    expect(wakePairs(undefined, party, () => true)).toEqual([]);
  });
});
